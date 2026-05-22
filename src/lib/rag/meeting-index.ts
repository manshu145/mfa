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
 *
 * Sanitisation: transcripts arrive here from two paths. The pasted path
 * runs `sanitizeText` (DOMPurify allowlist) at the server-action boundary
 * in app/(app)/meetings/_actions.ts before insert. The Whisper path is
 * different: app/api/meetings/[id]/process/route.ts cannot import
 * `sanitizeText` directly because `isomorphic-dompurify` transitively
 * pulls jsdom and Next.js's route bundler fails to inline jsdom's
 * default-stylesheet.css. That route falls back to a small in-route
 * regex stripper (`stripHtmlBasic`). Whisper output is plain text in
 * practice and the chunker downstream re-tokenises everything, so the
 * exposure is acceptable. We do not re-sanitise here.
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

  const result = await indexDocument({
    orgId: input.orgId,
    documentId,
    fullText: input.transcriptText,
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
