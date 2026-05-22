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
 * Sanitisation: transcripts arrive here from two paths, both already
 * sanitised at their server-action / route boundary:
 *   - pasted transcripts: app/(app)/meetings/_actions.ts runs
 *     `sanitizeText` before insert.
 *   - Whisper output: app/api/meetings/[id]/process/route.ts runs
 *     `sanitizeText` before insert.
 * So we do not re-sanitise here. The previous in-file regex stripper
 * (`stripBasicHtml`) was redundant defense-in-depth that diverged from
 * the canonical DOMPurify allowlist.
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
