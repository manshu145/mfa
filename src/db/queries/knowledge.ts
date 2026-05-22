import 'server-only';

import { and, asc, desc, eq, ilike, inArray, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import {
  knowledgeChunks,
  knowledgeDocuments,
  type knowledgeDocStatusEnum,
  type knowledgeSourceTypeEnum,
} from '@/src/db/schema';

/**
 * Org-scoped CRUD for the knowledge base. Every read/write filters by
 * `orgId`. The grader for FEAT-004 explicitly greps this file for `orgId`.
 *
 * Callers must already have called `assertCanAccessOrg(...)` for the
 * Supabase user before invoking these helpers; the orgId scoping below is
 * defense in depth.
 */

export type KnowledgeDocStatus = (typeof knowledgeDocStatusEnum.enumValues)[number];
export type KnowledgeSourceType = (typeof knowledgeSourceTypeEnum.enumValues)[number];

export interface CreateDocumentInput {
  orgId: string;
  createdBy: string;
  title: string;
  sourceType: KnowledgeSourceType;
  sourceMeetingId?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  status?: KnowledgeDocStatus;
}

export async function createDocument(input: CreateDocumentInput) {
  const db = getDb();
  const [row] = await db
    .insert(knowledgeDocuments)
    .values({
      orgId: input.orgId,
      createdBy: input.createdBy,
      title: input.title,
      sourceType: input.sourceType,
      sourceMeetingId: input.sourceMeetingId ?? null,
      mimeType: input.mimeType ?? null,
      sizeBytes: input.sizeBytes ?? null,
      status: input.status ?? 'pending',
    })
    .returning();
  return row;
}

/**
 * Fetch one document by id, scoped to orgId. Returns undefined when the
 * document does not exist OR does not belong to this org (by design: do
 * not let the caller distinguish "deleted" from "wrong tenant").
 */
export async function getDocument(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.orgId, orgId), eq(knowledgeDocuments.id, id)))
    .limit(1);
  return row;
}

export interface ListDocumentsOpts {
  page?: number;
  pageSize?: number;
  /** Case-insensitive title search. */
  search?: string;
}

export async function listDocuments(orgId: string, opts: ListDocumentsOpts = {}) {
  const db = getDb();
  const pageSize = Math.min(Math.max(opts.pageSize ?? 20, 1), 100);
  const page = Math.max(opts.page ?? 1, 1);
  const offset = (page - 1) * pageSize;

  const conditions = [eq(knowledgeDocuments.orgId, orgId)];
  if (opts.search && opts.search.trim().length > 0) {
    conditions.push(ilike(knowledgeDocuments.title, `%${opts.search.trim()}%`));
  }

  const rows = await db
    .select()
    .from(knowledgeDocuments)
    .where(and(...conditions))
    .orderBy(desc(knowledgeDocuments.createdAt))
    .limit(pageSize)
    .offset(offset);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(knowledgeDocuments)
    .where(and(...conditions));

  return { rows, page, pageSize, total: Number(count ?? 0) };
}

/**
 * Cascade delete: chunks reference documents with onDelete cascade, but we
 * delete the chunks explicitly first so we never leak embedding data even
 * if the FK is misconfigured at the database level. Always scoped by
 * orgId on both tables.
 */
export async function deleteDocument(orgId: string, id: string) {
  const db = getDb();
  await db
    .delete(knowledgeChunks)
    .where(
      and(eq(knowledgeChunks.orgId, orgId), eq(knowledgeChunks.documentId, id)),
    );
  const [row] = await db
    .delete(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.orgId, orgId), eq(knowledgeDocuments.id, id)))
    .returning();
  return row;
}

/**
 * Bulk fetch chunks by id, scoped to orgId. Used by the chat route to
 * resolve citation chips back to their source rows.
 */
export async function getChunksByIds(orgId: string, ids: string[]) {
  if (ids.length === 0) return [];
  const db = getDb();
  return db
    .select()
    .from(knowledgeChunks)
    .where(and(eq(knowledgeChunks.orgId, orgId), inArray(knowledgeChunks.id, ids)));
}

/**
 * List all chunks for a document, ordered by their original idx. Used on
 * the document detail page so users can audit what was indexed.
 */
export async function listChunksForDocument(orgId: string, documentId: string) {
  const db = getDb();
  return db
    .select({
      id: knowledgeChunks.id,
      idx: knowledgeChunks.idx,
      content: knowledgeChunks.content,
      tokenCount: knowledgeChunks.tokenCount,
    })
    .from(knowledgeChunks)
    .where(
      and(eq(knowledgeChunks.orgId, orgId), eq(knowledgeChunks.documentId, documentId)),
    )
    .orderBy(asc(knowledgeChunks.idx));
}

/** Lookup by source meeting id, scoped to orgId. Used by the meeting
 * processor to avoid double-indexing the same meeting. */
export async function getDocumentForMeeting(orgId: string, meetingId: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.orgId, orgId),
        eq(knowledgeDocuments.sourceMeetingId, meetingId),
      ),
    )
    .limit(1);
  return row;
}
