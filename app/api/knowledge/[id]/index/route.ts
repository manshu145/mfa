import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { getDocument, listChunksForDocument } from '@/src/db/queries/knowledge';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { aiLimiter } from '@/src/lib/security/ratelimit';
import { createSupabaseServerClient } from '@/src/lib/supabase/server';
import { indexDocument } from '@/src/lib/rag/index';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const idSchema = z.string().uuid();

/**
 * POST /api/knowledge/[id]/index
 *
 * Re-indexes an existing document. Reads the document's chunks back into
 * memory by joining their content (when available). For documents created
 * by the upload form the indexing already ran in the server action; this
 * endpoint exists for retries and for the meeting auto-index helper that
 * supplies a `text` body.
 */

interface Ctx {
  params: Promise<{ id: string }>;
}

const bodySchema = z
  .object({
    text: z.string().min(1).max(500_000).optional(),
  })
  .strict();

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid document id.' }, { status: 400 });
  }

  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return NextResponse.json(
      { error: 'Auth is not configured for this environment.' },
      { status: 503 },
    );
  }
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const limit = await aiLimiter.limit(`kb-index:${user.id}`);
  if (!limit.success) {
    return NextResponse.json(
      { error: 'AI rate limit reached. Try again in a minute.' },
      { status: 429 },
    );
  }

  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    return NextResponse.json({ error: 'Database is not configured.' }, { status: 503 });
  }
  if (!orgId) {
    return NextResponse.json({ error: 'No active organization.' }, { status: 403 });
  }

  try {
    await assertCanAccessOrg(user.id, orgId, 'member');
  } catch (err) {
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json({ error: 'Permission check failed.' }, { status: 500 });
  }

  let bodyText: string | undefined;
  try {
    const raw = await req.text();
    if (raw.length > 0) {
      const parsed = bodySchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
      }
      bodyText = parsed.data.text;
    }
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  let document;
  try {
    document = await getDocument(orgId, parsedId.data);
  } catch {
    return NextResponse.json({ error: 'Document lookup failed.' }, { status: 503 });
  }
  if (!document) {
    return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  }

  // If the caller did not supply text, reconstitute from existing chunks.
  let fullText = bodyText ?? '';
  if (!bodyText) {
    try {
      const existing = await listChunksForDocument(orgId, document.id);
      fullText = existing.map((c) => c.content).join('\n\n');
    } catch {
      return NextResponse.json({ error: 'Could not read existing chunks.' }, { status: 503 });
    }
  }

  if (fullText.trim().length === 0) {
    return NextResponse.json(
      { status: 'failed', error: 'No content to index.' },
      { status: 400 },
    );
  }

  const result = await indexDocument({
    orgId,
    documentId: document.id,
    fullText,
  });

  if (result.status === 'ready') {
    return NextResponse.json({ status: 'ready', chunkCount: result.chunkCount });
  }
  return NextResponse.json(
    { status: 'failed', error: result.error ?? 'Indexing failed.' },
    { status: 502 },
  );
}
