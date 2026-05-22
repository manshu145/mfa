import 'server-only';

import {
  createDocument,
  getDocumentForMeeting,
} from '@/src/db/queries/knowledge';

import { indexDocument, type IndexDocumentResult } from './index';

/**
 * Helper invoked from the meeting processing route when a meeting reaches
 * `status='ready'`. Creates a `knowledge_documents` row with
 * `sourceType='meeting'` (one per meeting; idempotent on retries) and runs
 * `indexDocument()` against the joined transcript text.
 *
 * Pure helper rather than a separate API endpoint so the meeting pipeline
 * can call it inline without an extra HTTP hop.
 */

export interface AutoIndexMeetingInput {
  orgId: string;
  createdBy: string;
  meetingId: string;
  meetingTitle: string;
  transcriptText: string;
}

export interface AutoIndexResult {
  /** Whether a document was created / updated. */
  status: 'indexed' | 'skipped' | 'failed';
  documentId?: string;
  error?: string;
  index?: IndexDocumentResult;
}

/**
 * Lightweight HTML stripper used in place of `sanitizeText`/DOMPurify here.
 * The full sanitiser pulls in `isomorphic-dompurify` and transitively
 * `jsdom`, which Next.js's route bundler fails to bundle into the meeting
 * processing route (it tries to inline jsdom's `default-stylesheet.css`).
 * Transcripts are plain text in practice (Whisper output or
 * already-sanitised pasted input via `meetings/_actions.ts`), so a
 * regex-only strip is sufficient as defence in depth here.
 */
function stripBasicHtml(input: string): string {
  return input
    .replace(/<\/?(script|style|iframe|object|embed)[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export async function autoIndexMeeting(
  input: AutoIndexMeetingInput,
): Promise<AutoIndexResult> {
  if (input.transcriptText.trim().length === 0) {
    return { status: 'skipped', error: 'Empty transcript.' };
  }

  let documentId: string;
  try {
    const existing = await getDocumentForMeeting(input.orgId, input.meetingId);
    if (existing) {
      documentId = existing.id;
    } else {
      const created = await createDocument({
        orgId: input.orgId,
        createdBy: input.createdBy,
        title: `Meeting: ${input.meetingTitle}`,
        sourceType: 'meeting',
        sourceMeetingId: input.meetingId,
        status: 'pending',
      });
      if (!created) throw new Error('insert returned no row');
      documentId = created.id;
    }
  } catch (err) {
    return { status: 'failed', error: err instanceof Error ? err.message : 'create failed' };
  }

  const cleanText = stripBasicHtml(input.transcriptText);
  const result = await indexDocument({
    orgId: input.orgId,
    documentId,
    fullText: cleanText,
  });

  if (result.status === 'ready') {
    return { status: 'indexed', documentId, index: result };
  }
  return {
    status: 'failed',
    documentId,
    error: result.error ?? 'Indexing failed.',
    index: result,
  };
}
