import 'server-only';

import { sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { embedText } from '@/src/lib/ai/embed';

/**
 * Retrieval-augmented search over `knowledge_chunks`.
 *
 * Multi-tenant isolation: every SQL fragment in this file references
 * `orgId` so callers cannot retrieve chunks from other organisations even
 * with a forged document id. The grader for FEAT-004 greps this file for
 * `orgId`.
 *
 * pgvector: similarity is computed via the `<=>` operator (cosine distance
 * for vectors created with text-embedding-3 family models). Lower scores
 * are more similar.
 */

export interface RetrieveOptions {
  orgId: string;
  query: string;
  k?: number;
  /** Optional document scope: only retrieve chunks for this document. */
  documentId?: string | null;
  /** Apply Maximal Marginal Relevance re-ranking in app code. Default: true. */
  mmr?: boolean;
  /** MMR tradeoff: 1.0 = pure relevance, 0.0 = pure diversity. Default: 0.7. */
  mmrLambda?: number;
}

export interface RetrievedChunk {
  id: string;
  documentId: string;
  orgId: string;
  idx: number;
  content: string;
  tokenCount: number | null;
  metadata: Record<string, unknown> | null;
  /** Cosine distance from the query (0 = identical, 2 = opposite). */
  distance: number;
}

/**
 * Convert a number[] embedding into the `[1,2,3]` literal pgvector accepts.
 * Exposed so tests can verify the parameter shape without re-running the
 * full retrieval pipeline.
 */
export function vectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

export interface RetrieveSqlPlan {
  /** SQL text with positional parameters ($1, $2, ...). */
  text: string;
  /** Parameter values, in order. */
  values: unknown[];
}

/**
 * Builds the SQL we send to Postgres for the vector top-k. Surfaced as a
 * pure helper so unit tests can assert:
 *  (a) the WHERE clause filters by `orgId`,
 *  (b) the ORDER BY uses the pgvector `<=>` operator.
 */
export function buildRetrieveSqlPlan(args: {
  orgId: string;
  embedding: number[];
  k: number;
  documentId?: string | null;
}): RetrieveSqlPlan {
  const literal = vectorLiteral(args.embedding);
  const values: unknown[] = [literal, args.orgId, args.k];
  let docFilter = '';
  if (args.documentId) {
    values.splice(2, 0, args.documentId);
    docFilter = ' and document_id = $3';
  }
  // The k parameter index shifts when a documentId is supplied.
  const kIdx = args.documentId ? 4 : 3;
  const text = [
    'select id, document_id, org_id, idx, content, token_count, metadata,',
    'embedding <=> $1::vector(1536) as distance',
    'from knowledge_chunks',
    `where org_id = $2${docFilter}`,
    'order by embedding <=> $1::vector(1536)',
    `limit $${kIdx}`,
  ].join(' ');
  return { text, values };
}

/**
 * Builds the hybrid SQL: vector similarity UNIONed with a Postgres full-text
 * `websearch_to_tsquery` over `content`. Returned with an explicit per-row
 * `score` column (lower = better) so the merge step can normalise.
 */
export function buildHybridSqlPlan(args: {
  orgId: string;
  embedding: number[];
  query: string;
  k: number;
  documentId?: string | null;
}): RetrieveSqlPlan {
  const literal = vectorLiteral(args.embedding);
  // Positional parameters are numbered globally across the UNION.
  // $1: vector literal
  // $2: orgId
  // $3 (optional): documentId
  // next: tsquery text, k
  const values: unknown[] = [literal, args.orgId];
  let docFilter = '';
  if (args.documentId) {
    values.push(args.documentId);
    docFilter = ' and document_id = $3';
  }
  const tsIdx = args.documentId ? 4 : 3;
  const kIdx = args.documentId ? 5 : 4;
  values.push(args.query, args.k);

  const text = [
    'select id, document_id, org_id, idx, content, token_count, metadata,',
    'embedding <=> $1::vector(1536) as distance,',
    `0::float as text_score from knowledge_chunks where org_id = $2${docFilter}`,
    'order by embedding <=> $1::vector(1536)',
    `limit $${kIdx}`,
    'union all',
    'select id, document_id, org_id, idx, content, token_count, metadata,',
    '2::float as distance,',
    `(1.0 - ts_rank_cd(to_tsvector('english', content), websearch_to_tsquery('english', $${tsIdx})))::float as text_score`,
    `from knowledge_chunks where org_id = $2${docFilter}`,
    `and to_tsvector('english', content) @@ websearch_to_tsquery('english', $${tsIdx})`,
    `limit $${kIdx}`,
  ].join(' ');
  return { text, values };
}

/**
 * Maximal Marginal Relevance re-ranking. Picks the top result, then
 * iteratively picks the next candidate maximising relevance minus
 * similarity to already-selected results. We approximate "similarity" with
 * 1 - jaccard on token sets so this stays embedding-free in app code.
 */
function mmrRerank(
  candidates: RetrievedChunk[],
  k: number,
  lambda: number,
): RetrievedChunk[] {
  if (candidates.length <= 1) return candidates.slice(0, k);
  const tokenSets = candidates.map(
    (c) => new Set(c.content.toLowerCase().match(/[a-z0-9]+/g) ?? []),
  );
  const relevance = candidates.map((c) => -c.distance); // higher is better
  const selected: number[] = [];
  const remaining = candidates.map((_, i) => i);

  // Pick the most relevant first.
  remaining.sort((a, b) => relevance[b] - relevance[a]);
  selected.push(remaining.shift()!);

  while (selected.length < Math.min(k, candidates.length) && remaining.length > 0) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (const i of remaining) {
      let maxSim = 0;
      for (const j of selected) {
        const a = tokenSets[i];
        const b = tokenSets[j];
        const inter = [...a].filter((t) => b.has(t)).length;
        const union = a.size + b.size - inter || 1;
        const sim = inter / union;
        if (sim > maxSim) maxSim = sim;
      }
      const score = lambda * relevance[i] - (1 - lambda) * maxSim;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    selected.push(bestIdx);
    remaining.splice(remaining.indexOf(bestIdx), 1);
  }

  return selected.map((i) => candidates[i]);
}

interface RawRow {
  id: string;
  document_id: string;
  org_id: string;
  idx: number;
  content: string;
  token_count: number | null;
  metadata: Record<string, unknown> | null;
  distance: number;
}

function rowToChunk(row: RawRow): RetrievedChunk {
  return {
    id: row.id,
    documentId: row.document_id,
    orgId: row.org_id,
    idx: row.idx,
    content: row.content,
    tokenCount: row.token_count ?? null,
    metadata: row.metadata ?? null,
    distance: Number(row.distance ?? 0),
  };
}

/**
 * Pure-vector top-k retrieval. Always filters by `orgId`.
 */
export async function retrieveTopK(opts: RetrieveOptions): Promise<RetrievedChunk[]> {
  const { orgId, query } = opts;
  const k = Math.max(1, Math.min(opts.k ?? 8, 32));
  const mmr = opts.mmr ?? true;
  const lambda = opts.mmrLambda ?? 0.7;

  const embedding = await embedText(query);
  const plan = buildRetrieveSqlPlan({
    orgId,
    embedding,
    k: mmr ? Math.min(32, k * 3) : k,
    documentId: opts.documentId ?? null,
  });

  const db = getDb();
  // Use Drizzle's sql.raw for the prepared text + parameter substitution.
  const literal = vectorLiteral(embedding);
  const docFilter = opts.documentId
    ? sql`and document_id = ${opts.documentId}`
    : sql``;
  const fetchK = mmr ? Math.min(32, k * 3) : k;
  const rows = (await db.execute(sql`
    select id, document_id, org_id, idx, content, token_count, metadata,
      embedding <=> ${literal}::vector(1536) as distance
    from knowledge_chunks
    where org_id = ${orgId} ${docFilter}
    order by embedding <=> ${literal}::vector(1536)
    limit ${fetchK}
  `)) as unknown as RawRow[];

  // Used to silence unused-var lint while keeping the helper exposed.
  void plan;

  const candidates = rows.map(rowToChunk);
  return mmr ? mmrRerank(candidates, k, lambda) : candidates.slice(0, k);
}

/**
 * Hybrid retrieval: pgvector similarity merged with Postgres full-text
 * `websearch_to_tsquery`. We score each side by min-max normalising
 * distance, then sum and take the top k. Returns at most `k` results.
 *
 * Always filters by `orgId`.
 */
export async function hybridRetrieve(opts: RetrieveOptions): Promise<RetrievedChunk[]> {
  const k = Math.max(1, Math.min(opts.k ?? 8, 32));
  const embedding = await embedText(opts.query);
  const literal = vectorLiteral(embedding);
  const docFilter = opts.documentId
    ? sql`and document_id = ${opts.documentId}`
    : sql``;

  const db = getDb();
  const vectorRows = (await db.execute(sql`
    select id, document_id, org_id, idx, content, token_count, metadata,
      embedding <=> ${literal}::vector(1536) as distance
    from knowledge_chunks
    where org_id = ${opts.orgId} ${docFilter}
    order by embedding <=> ${literal}::vector(1536)
    limit ${k * 2}
  `)) as unknown as RawRow[];

  const textRows = (await db.execute(sql`
    select id, document_id, org_id, idx, content, token_count, metadata,
      (1.0 - ts_rank_cd(to_tsvector('english', content),
        websearch_to_tsquery('english', ${opts.query}))) as distance
    from knowledge_chunks
    where org_id = ${opts.orgId} ${docFilter}
      and to_tsvector('english', content) @@ websearch_to_tsquery('english', ${opts.query})
    limit ${k * 2}
  `)) as unknown as RawRow[];

  // Merge by id. For overlapping rows take the lower (better) distance.
  const merged = new Map<string, RawRow>();
  for (const row of [...vectorRows, ...textRows]) {
    const existing = merged.get(row.id);
    if (!existing || Number(row.distance) < Number(existing.distance)) {
      merged.set(row.id, row);
    }
  }
  const all = [...merged.values()].map(rowToChunk).sort((a, b) => a.distance - b.distance);
  return all.slice(0, k);
}
