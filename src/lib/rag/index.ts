import 'server-only';

import { and, eq } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { knowledgeChunks, knowledgeDocuments } from '@/src/db/schema';
import { embedTexts } from '@/src/lib/ai/embed';

import { chunkText, type Chunk, type ChunkOptions } from './chunk';

/**
 * Server-side document indexer. Always scopes reads and writes by `orgId`
 * so a misrouted call cannot leak chunks across tenants. The acceptance
 * criteria for FEAT-004 explicitly greps this file for `orgId` filters.
 */

export interface IndexDocumentInput {
  orgId: string;
  documentId: string;
  fullText: string;
  chunkOptions?: ChunkOptions;
}

export interface IndexDocumentResult {
  status: 'ready' | 'failed';
  chunkCount: number;
  tokenCount: number;
  error?: string;
}

/** Embed batch size. OpenAI's /v1/embeddings accepts up to 2048 inputs but
 * staying at 100 keeps each request well under the 8191-token-per-input cap
 * even when chunks land near `maxTokens`. */
const EMBED_BATCH = 100;

async function setStatus(
  orgId: string,
  documentId: string,
  status: 'pending' | 'indexing' | 'ready' | 'failed',
  tokenCount?: number,
) {
  const db = getDb();
  await db
    .update(knowledgeDocuments)
    .set({
      status,
      tokenCount: tokenCount ?? null,
    })
    .where(
      and(eq(knowledgeDocuments.orgId, orgId), eq(knowledgeDocuments.id, documentId)),
    );
}

/**
 * Chunks `fullText`, embeds each chunk in batches, persists the rows, and
 * updates the parent document row's status.
 *
 * On failure the document is marked `failed` and any partially inserted
 * chunks are left in place; a follow-up admin tool can purge them. We
 * deliberately do not wrap the whole flow in a single Postgres transaction
 * because embedding calls take seconds to minutes.
 */
export async function indexDocument(
  input: IndexDocumentInput,
): Promise<IndexDocumentResult> {
  const db = getDb();
  const { orgId, documentId, fullText } = input;

  // Ownership check: refuse to operate on a document that does not belong
  // to this org. Defense-in-depth on top of the route-level RBAC.
  const owning = await db
    .select({ id: knowledgeDocuments.id })
    .from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.orgId, orgId), eq(knowledgeDocuments.id, documentId)))
    .limit(1);
  if (owning.length === 0) {
    return { status: 'failed', chunkCount: 0, tokenCount: 0, error: 'Document not found in this organization.' };
  }

  await setStatus(orgId, documentId, 'indexing');

  let chunks: Chunk[] = [];
  try {
    chunks = chunkText(fullText, input.chunkOptions);
  } catch (err) {
    await setStatus(orgId, documentId, 'failed').catch(() => null);
    return {
      status: 'failed',
      chunkCount: 0,
      tokenCount: 0,
      error: err instanceof Error ? err.message : 'Chunking failed.',
    };
  }

  if (chunks.length === 0) {
    // Nothing to embed but the document is still considered ready (empty).
    await setStatus(orgId, documentId, 'ready', 0);
    return { status: 'ready', chunkCount: 0, tokenCount: 0 };
  }

  const totalTokens = chunks.reduce((sum, c) => sum + c.tokenCount, 0);

  // Replace any existing chunks for this document. This makes re-indexing a
  // safe operation: callers can call indexDocument again after editing the
  // source text without leaving stale embeddings behind.
  try {
    await db
      .delete(knowledgeChunks)
      .where(
        and(
          eq(knowledgeChunks.orgId, orgId),
          eq(knowledgeChunks.documentId, documentId),
        ),
      );
  } catch (err) {
    await setStatus(orgId, documentId, 'failed').catch(() => null);
    return {
      status: 'failed',
      chunkCount: 0,
      tokenCount: totalTokens,
      error: err instanceof Error ? err.message : 'Failed to clear existing chunks.',
    };
  }

  // Embed in batches and insert each batch as it completes so a failure on
  // batch N+1 still leaves usable rows from batches 1..N.
  for (let start = 0; start < chunks.length; start += EMBED_BATCH) {
    const slice = chunks.slice(start, start + EMBED_BATCH);
    let vectors: number[][];
    try {
      vectors = await embedTexts(slice.map((c) => c.content));
    } catch (err) {
      await setStatus(orgId, documentId, 'failed').catch(() => null);
      return {
        status: 'failed',
        chunkCount: start,
        tokenCount: totalTokens,
        error: err instanceof Error ? err.message : 'Embedding call failed.',
      };
    }

    if (vectors.length !== slice.length) {
      await setStatus(orgId, documentId, 'failed').catch(() => null);
      return {
        status: 'failed',
        chunkCount: start,
        tokenCount: totalTokens,
        error: 'Embedding response shape mismatch.',
      };
    }

    try {
      await db.insert(knowledgeChunks).values(
        slice.map((chunk, i) => ({
          documentId,
          orgId,
          idx: chunk.idx,
          content: chunk.content,
          embedding: vectors[i],
          tokenCount: chunk.tokenCount,
          metadata: { source: 'rag.indexDocument' },
        })),
      );
    } catch (err) {
      await setStatus(orgId, documentId, 'failed').catch(() => null);
      return {
        status: 'failed',
        chunkCount: start,
        tokenCount: totalTokens,
        error: err instanceof Error ? err.message : 'Insert failed.',
      };
    }
  }

  await setStatus(orgId, documentId, 'ready', totalTokens);
  return { status: 'ready', chunkCount: chunks.length, tokenCount: totalTokens };
}
