'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import {
  createDocument,
  deleteDocument,
  type KnowledgeSourceType,
} from '@/src/db/queries/knowledge';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { requireSessionUser } from '@/src/lib/auth/session';
import { uploadLimiter, defaultLimiter } from '@/src/lib/security/ratelimit';
import { sanitizeText } from '@/src/lib/security/sanitize';
import { indexDocument } from '@/src/lib/rag/index';

/**
 * Server actions for the knowledge base UI. Mutating actions all enforce
 * RBAC + rate limiting + sanitisation, and the file is marked `'use server'`
 * so client components can import them safely.
 */

const titleSchema = z.string().min(1, 'Title is required.').max(200, 'Title is too long.');
const textSchema = z
  .string()
  .min(1, 'Paste some content or upload a file.')
  .max(500_000, 'Document is too large. Split it into smaller files.');
const idSchema = z.string().uuid('Invalid id.');

const ALLOWED_TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/x-markdown']);
const ALLOWED_TEXT_EXTS = new Set(['txt', 'md', 'markdown']);
const MAX_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB plain text

/**
 * PDF strategy: this action does NOT accept .pdf uploads.
 *
 * Rationale: `pdf-parse` and `pdfjs-dist` either pull native deps that
 * bloat the Next.js build artifact (pdfjs-dist's font shapes alone are
 * megabytes) or shell out to a Node-only buffer adapter that breaks the
 * App Router's Edge bundling. The upload form (components/knowledge/
 * upload-form.tsx) tells users to paste the text directly, which keeps
 * the build deterministic and avoids wedging the production deploy on a
 * native-binding install failure.
 *
 * If a future iteration adds a worker queue, the PDF parse can move
 * server-side without changing this contract.
 */
const REJECT_PDF_MESSAGE =
  'PDF parsing is not enabled on this build. Open the PDF, copy the text, and paste it below.';

export interface CreateKnowledgeDocumentState {
  error?: string;
  fieldErrors?: Record<string, string>;
  documentId?: string;
}

interface ResolvedActor {
  userId: string;
  orgId: string;
}

async function resolveActor(): Promise<
  { ok: true; actor: ResolvedActor } | { ok: false; error: string }
> {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    return { ok: false, error: 'Database is not configured.' };
  }
  if (!orgId) {
    return {
      ok: false,
      error:
        'You are not a member of any organization yet. Create or join one before continuing.',
    };
  }
  try {
    await assertCanAccessOrg(user.id, orgId, 'member');
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: err.message };
    return { ok: false, error: 'Permission check failed.' };
  }
  return { ok: true, actor: { userId: user.id, orgId } };
}

async function readTextFromUpload(file: File): Promise<{ text: string; error?: string }> {
  if (file.size > MAX_TEXT_BYTES) {
    return { text: '', error: 'File must be 2 MB or smaller.' };
  }
  const lower = file.name.toLowerCase();
  const ext = lower.split('.').pop() ?? '';
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    return { text: '', error: REJECT_PDF_MESSAGE };
  }
  const typeOk = file.type ? ALLOWED_TEXT_TYPES.has(file.type) : true;
  const extOk = ALLOWED_TEXT_EXTS.has(ext);
  if (!typeOk && !extOk) {
    return { text: '', error: 'Only .txt and .md files are supported.' };
  }
  try {
    const text = await file.text();
    return { text };
  } catch {
    return { text: '', error: 'Could not read the file.' };
  }
}

/**
 * Creates a knowledge document from pasted text or a .txt/.md upload, then
 * triggers POST /api/knowledge/[id]/index to index it asynchronously. We
 * fire the index call without awaiting the body so the redirect happens
 * promptly; the document detail page polls status.
 */
export async function createKnowledgeDocumentAction(
  _prev: CreateKnowledgeDocumentState | undefined,
  formData: FormData,
): Promise<CreateKnowledgeDocumentState> {
  const titleRaw = formData.get('title');
  const textRaw = formData.get('text');
  const fileRaw = formData.get('file');

  const titleResult = titleSchema.safeParse(typeof titleRaw === 'string' ? titleRaw : '');
  const fieldErrors: Record<string, string> = {};
  if (!titleResult.success) {
    fieldErrors.title = titleResult.error.issues[0]?.message ?? 'Invalid title.';
  }

  let bodyText = '';
  let sourceType: KnowledgeSourceType = 'paste';
  let mimeType: string | null = null;
  let sizeBytes: number | null = null;

  if (fileRaw instanceof File && fileRaw.size > 0) {
    const { text, error } = await readTextFromUpload(fileRaw);
    if (error) {
      fieldErrors.file = error;
    } else {
      bodyText = text;
      sourceType = 'upload';
      mimeType = fileRaw.type || 'text/plain';
      sizeBytes = fileRaw.size;
    }
  } else if (typeof textRaw === 'string' && textRaw.trim().length > 0) {
    bodyText = textRaw;
  }

  if (!fieldErrors.file && bodyText.trim().length === 0) {
    fieldErrors.text = 'Paste some content or upload a file.';
  } else if (!fieldErrors.file) {
    const tParse = textSchema.safeParse(bodyText);
    if (!tParse.success) {
      fieldErrors.text = tParse.error.issues[0]?.message ?? 'Invalid content.';
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Please fix the errors below.', fieldErrors };
  }

  const actorResult = await resolveActor();
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await uploadLimiter.limit(`upload:${actor.userId}`);
  if (!limit.success) {
    return { error: 'Too many uploads. Please wait a minute and try again.' };
  }

  const cleanTitle = sanitizeText(titleResult.data!);
  const cleanText = sanitizeText(bodyText);

  let documentId: string;
  try {
    const doc = await createDocument({
      orgId: actor.orgId,
      createdBy: actor.userId,
      title: cleanTitle,
      sourceType,
      mimeType,
      sizeBytes,
      status: 'pending',
    });
    if (!doc) throw new Error('insert returned no row');
    documentId = doc.id;
  } catch {
    return { error: 'Could not create the document. Check that DATABASE_URL is configured.' };
  }

  // Kick off indexing in-process. We deliberately await so that on success
  // the document is `ready` by the time we redirect to its detail page,
  // and on failure the detail page shows the error immediately. For very
  // large documents this can be slow; a follow-up should move to a queue.
  try {
    await indexDocument({
      orgId: actor.orgId,
      documentId,
      fullText: cleanText,
    });
  } catch {
    // Index errors are persisted to status=failed inside indexDocument;
    // we still redirect so the user lands on the detail page.
  }

  revalidatePath('/knowledge');
  redirect(`/knowledge/${documentId}`);
}

export interface KnowledgeMutationState {
  ok?: true;
  error?: string;
}

export async function deleteKnowledgeDocumentAction(
  documentId: string,
): Promise<KnowledgeMutationState> {
  const parsed = idSchema.safeParse(documentId);
  if (!parsed.success) return { error: 'Invalid document id.' };

  const actorResult = await resolveActor();
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await defaultLimiter.limit(`kb-delete:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  try {
    await deleteDocument(actor.orgId, parsed.data);
  } catch {
    return { error: 'Could not delete the document.' };
  }
  revalidatePath('/knowledge');
  return { ok: true };
}
