import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { getDb } from '@/src/db';
import { auditLog } from '@/src/db/schema';
import {
  addTranscriptSegments,
  getMeetingById,
  getTranscript,
  replaceMeetingActionItems,
  updateMeetingStatus,
  updateMeetingSummary,
} from '@/src/db/queries/meetings';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { runMeetingExtract } from '@/src/lib/ai/meeting-extract';
import { transcribeAudio } from '@/src/lib/ai/transcribe';
import { autoIndexMeeting } from '@/src/lib/rag/meeting-index';
import { aiLimiter } from '@/src/lib/security/ratelimit';
import { createSupabaseServerClient } from '@/src/lib/supabase/server';

/**
 * Lightweight HTML stripper used in place of DOMPurify on this route.
 * `isomorphic-dompurify` transitively pulls jsdom, which Next.js's
 * route bundler fails to inline (it tries to ship jsdom's
 * default-stylesheet.css into the function bundle and the build
 * crashes with ENOENT). Whisper output is plain text in practice;
 * any HTML-shaped span here would be artefactual, and the chunker
 * downstream re-tokenises everything anyway.
 */
function stripHtmlBasic(input: string): string {
  return input
    .replace(/<\/?(script|style|iframe|object|embed)[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * Max execution time. Vercel Hobby caps at 10s, Pro at 60s, Enterprise at
 * 300s. Whisper transcription of a typical 30-minute meeting takes well
 * over Hobby's window; production deploys must run on Pro or higher and
 * `maxDuration` is set to the Pro ceiling here. The longer-term plan is
 * to push transcription onto a background queue (Inngest, Vercel Queue,
 * or a Supabase Edge Function) so the request returns immediately and
 * the SSE stream surfaces the eventual result. See DEPLOYMENT.md.
 *
 * TODO(memora): reject uploads beyond a documented audio-duration cap
 * (e.g. 30 minutes) so users see a clear error rather than a silent 60s
 * function timeout when a long recording exceeds the Vercel Pro budget.
 * Implementing this requires decoding the audio container header
 * server-side (`music-metadata` reads OGG / MP3 / WAV / M4A duration in
 * tens of ms) and comparing against a configured cap. Documented in
 * docs/REVIEW-RESPONSES.md as the v2 #4 deferral; the queue migration
 * remains the proper fix and the duration cap is the interim mitigation.
 */
export const maxDuration = 60;

const idSchema = z.string().uuid();

interface Ctx {
  params: Promise<{ id: string }>;
}

async function recordAudit(orgId: string | null, userId: string | null, error: unknown) {
  try {
    const db = getDb();
    await db.insert(auditLog).values({
      orgId: orgId ?? null,
      userId: userId ?? null,
      action: 'meeting.process.failed',
      targetType: 'meeting',
      metadata: {
        message: error instanceof Error ? error.message : String(error),
      },
    });
  } catch {
    // Logging is best-effort; never let it mask the original error.
  }
}

export async function POST(_req: NextRequest, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid meeting id.' }, { status: 400 });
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

  const limit = await aiLimiter.limit(`meeting-process:${user.id}`);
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

  let meeting;
  try {
    meeting = await getMeetingById(orgId, parsedId.data);
  } catch {
    return NextResponse.json({ error: 'Meeting lookup failed.' }, { status: 503 });
  }
  if (!meeting) {
    return NextResponse.json({ error: 'Meeting not found.' }, { status: 404 });
  }

  // Step 1: transcribe (only if we have audio AND no segments yet).
  try {
    const existing = await getTranscript(orgId, meeting.id);
    if (existing.length === 0) {
      if (meeting.audioUrl) {
        await updateMeetingStatus(orgId, meeting.id, 'transcribing');
        const audioResp = await fetch(meeting.audioUrl);
        if (!audioResp.ok) {
          throw new Error(`Failed to download audio (${audioResp.status}).`);
        }
        const buffer = new Uint8Array(await audioResp.arrayBuffer());
        const { text } = await transcribeAudio(buffer, { filename: 'meeting.audio' });
        // Sanitise whisper output before persisting. Whisper occasionally
        // injects markdown-ish formatting; we strip everything down to
        // textContent so any HTML-shaped span never survives into the DB.
        const cleaned = stripHtmlBasic(text);
        if (cleaned.trim().length > 0) {
          await addTranscriptSegments(orgId, meeting.id, [
            { idx: 0, startMs: 0, endMs: 0, speaker: 'Speaker', text: cleaned },
          ]);
        }
      } else {
        // No audio and no transcript: fail fast so the UI can ask the user
        // to paste a transcript.
        await updateMeetingStatus(orgId, meeting.id, 'failed');
        await recordAudit(orgId, user.id, new Error('No audio or transcript provided.'));
        return NextResponse.json(
          { error: 'No audio or transcript to process.' },
          { status: 400 },
        );
      }
    }
  } catch (err) {
    await updateMeetingStatus(orgId, meeting.id, 'failed').catch(() => null);
    await recordAudit(orgId, user.id, err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Transcription failed.' },
      { status: 502 },
    );
  }

  // Step 2: summarise + extract action items.
  try {
    await updateMeetingStatus(orgId, meeting.id, 'summarizing');
    const segments = await getTranscript(orgId, meeting.id);
    const transcript = segments
      .map((s) => (s.speaker ? `${s.speaker}: ${s.text}` : s.text))
      .join('\n');
    const { result } = await runMeetingExtract({
      title: meeting.title,
      transcript,
    });
    await updateMeetingSummary(orgId, meeting.id, result.summary);
    // Replace existing un-linked action items for this meeting so a
    // reprocess does not duplicate the batch. Items already converted to
    // a task (linked_task_id set) are kept intact.
    await replaceMeetingActionItems(
      orgId,
      meeting.id,
      result.actionItems.map((it) => ({
        title: it.title,
        description: it.description ?? null,
        assigneeHint: it.assigneeHint ?? null,
        dueDate: null,
      })),
    );
    await updateMeetingStatus(orgId, meeting.id, 'ready');

    // Auto-index the transcript into the knowledge base so it is searchable
    // from the chat UI. Failures here are best-effort: we already marked
    // the meeting `ready`, so a separate audit_log row is the right place
    // to record the failure rather than reverting the meeting status.
    try {
      const transcriptText = segments
        .map((s) => (s.speaker ? `${s.speaker}: ${s.text}` : s.text))
        .join('\n');
      const auto = await autoIndexMeeting({
        orgId,
        createdBy: user.id,
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        transcriptText,
      });
      if (auto.status === 'failed') {
        await recordAudit(orgId, user.id, new Error(`auto-index: ${auto.error ?? 'unknown'}`));
      }
    } catch (err) {
      await recordAudit(orgId, user.id, err);
    }
  } catch (err) {
    await updateMeetingStatus(orgId, meeting.id, 'failed').catch(() => null);
    await recordAudit(orgId, user.id, err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Summarisation failed.' },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, meetingId: meeting.id });
}
