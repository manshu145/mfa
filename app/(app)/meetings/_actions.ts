'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/src/db';
import { actionItems as actionItemsTable, meetings as meetingsTable } from '@/src/db/schema';
import { createTask } from '@/src/db/queries/tasks';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { requireSessionUser } from '@/src/lib/auth/session';
import { defaultLimiter, uploadLimiter } from '@/src/lib/security/ratelimit';
import { sanitizeText } from '@/src/lib/security/sanitize';
import { createSupabaseServerClient } from '@/src/lib/supabase/server';
import {
  addTranscriptSegments,
  createMeeting,
  linkActionItemToTask,
  markActionItemDone,
  updateMeetingStatus,
} from '@/src/db/queries/meetings';

const ALLOWED_AUDIO_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB

const titleSchema = z.string().min(1, 'Title is required.').max(200, 'Title is too long.');
const transcriptSchema = z.string().max(200_000, 'Transcript is too long.').optional();
const idSchema = z.string().uuid('Invalid id.');

export interface CreateMeetingState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

interface ResolvedActor {
  userId: string;
  orgId: string;
}

async function resolveActor(
  requiredRole: 'member' | 'admin' | 'owner' = 'member',
): Promise<{ ok: true; actor: ResolvedActor } | { ok: false; error: string }> {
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
    await assertCanAccessOrg(user.id, orgId, requiredRole);
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: err.message };
    return { ok: false, error: 'Permission check failed.' };
  }
  return { ok: true, actor: { userId: user.id, orgId } };
}

async function tryUploadAudio(
  orgId: string,
  meetingId: string,
  audioFile: File,
): Promise<string | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const ext = audioFile.name.split('.').pop()?.toLowerCase() ?? 'audio';
    const safeExt = /^[a-z0-9]+$/.test(ext) ? ext : 'audio';
    const path = `${orgId}/${meetingId}.${safeExt}`;
    const buffer = await audioFile.arrayBuffer();
    const { error: uploadError } = await supabase.storage
      .from('meetings')
      .upload(path, buffer, {
        contentType: audioFile.type || 'application/octet-stream',
        upsert: true,
      });
    if (uploadError) return null;
    const { data: signed } = await supabase.storage
      .from('meetings')
      .createSignedUrl(path, 60 * 60 * 24);
    return signed?.signedUrl ?? null;
  } catch {
    return null;
  }
}

/**
 * Creates a meeting from either a pasted transcript or an uploaded audio
 * file. Validates input, enforces rate-limit + RBAC, attempts a Supabase
 * Storage upload (best-effort offline), and finally redirects to the new
 * meeting's detail page. The redirect call is intentionally outside the
 * try/catch so Next.js can propagate its internal NEXT_REDIRECT signal.
 */
export async function createMeetingAction(
  _prev: CreateMeetingState | undefined,
  formData: FormData,
): Promise<CreateMeetingState> {
  const titleRaw = formData.get('title');
  const transcriptRaw = formData.get('transcript');
  const file = formData.get('audio');

  const titleResult = titleSchema.safeParse(typeof titleRaw === 'string' ? titleRaw : '');
  const transcriptResult = transcriptSchema.safeParse(
    typeof transcriptRaw === 'string' && transcriptRaw.length > 0 ? transcriptRaw : undefined,
  );

  const fieldErrors: Record<string, string> = {};
  if (!titleResult.success) {
    fieldErrors.title = titleResult.error.issues[0]?.message ?? 'Invalid title.';
  }
  if (!transcriptResult.success) {
    fieldErrors.transcript = transcriptResult.error.issues[0]?.message ?? 'Invalid transcript.';
  }

  let audioFile: File | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_AUDIO_BYTES) {
      fieldErrors.audio = 'Audio file must be 25 MB or smaller.';
    } else if (file.type && !ALLOWED_AUDIO_TYPES.has(file.type)) {
      fieldErrors.audio = 'Unsupported audio format. Use mp3, m4a, wav, or webm.';
    } else {
      audioFile = file;
    }
  }

  const hasTranscript = transcriptResult.success && (transcriptResult.data?.length ?? 0) > 0;
  if (!hasTranscript && !audioFile && !fieldErrors.audio) {
    fieldErrors.audio = 'Provide either a transcript or an audio file.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Please fix the errors below.', fieldErrors };
  }

  // After the field-error guard above the parses must have succeeded.
  if (!titleResult.success) {
    return { error: 'Invalid title.' };
  }
  const titleValue = titleResult.data;

  const actorResult = await resolveActor('member');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await uploadLimiter.limit(`upload:${actor.userId}`);
  if (!limit.success) {
    return { error: 'Too many uploads. Please wait a minute and try again.' };
  }

  const cleanTitle = sanitizeText(titleValue);

  let meetingId: string;
  try {
    const meeting = await createMeeting({
      orgId: actor.orgId,
      createdBy: actor.userId,
      title: cleanTitle,
      status: 'pending',
    });
    if (!meeting) throw new Error('insert returned no row');
    meetingId = meeting.id;
  } catch {
    return { error: 'Could not create the meeting. Check that DATABASE_URL is configured.' };
  }

  if (audioFile) {
    const signedUrl = await tryUploadAudio(actor.orgId, meetingId, audioFile);
    if (signedUrl) {
      try {
        const db = getDb();
        await db
          .update(meetingsTable)
          .set({ audioUrl: signedUrl, updatedAt: new Date() })
          .where(and(eq(meetingsTable.orgId, actor.orgId), eq(meetingsTable.id, meetingId)));
      } catch {
        // Non-fatal.
      }
    }
  }

  if (hasTranscript && transcriptResult.success && transcriptResult.data) {
    try {
      const text = sanitizeText(transcriptResult.data);
      await addTranscriptSegments(actor.orgId, meetingId, [
        { idx: 0, startMs: 0, endMs: 0, speaker: 'Pasted', text },
      ]);
      await updateMeetingStatus(actor.orgId, meetingId, 'summarizing');
    } catch {
      // Non-fatal: detail page surfaces the failure and offers a retry.
    }
  }

  revalidatePath('/meetings');
  redirect(`/meetings/${meetingId}`);
}

export interface ActionItemMutationState {
  ok?: true;
  error?: string;
}

export async function markActionItemDoneAction(
  itemId: string,
  done: boolean,
): Promise<ActionItemMutationState> {
  const parsed = idSchema.safeParse(itemId);
  if (!parsed.success) return { error: 'Invalid action item id.' };

  const actorResult = await resolveActor('member');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await defaultLimiter.limit(`actionitem:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  try {
    await markActionItemDone(actor.orgId, parsed.data, done);
  } catch {
    return { error: 'Could not update the action item.' };
  }
  revalidatePath('/meetings');
  return { ok: true };
}

export async function linkActionItemToTaskAction(
  itemId: string,
): Promise<ActionItemMutationState> {
  const parsed = idSchema.safeParse(itemId);
  if (!parsed.success) return { error: 'Invalid action item id.' };

  const actorResult = await resolveActor('member');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await defaultLimiter.limit(`linktask:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  try {
    const db = getDb();
    const [item] = await db
      .select()
      .from(actionItemsTable)
      .where(
        and(eq(actionItemsTable.orgId, actor.orgId), eq(actionItemsTable.id, parsed.data)),
      )
      .limit(1);
    if (!item) return { error: 'Action item not found.' };

    const task = await createTask({
      orgId: actor.orgId,
      createdBy: actor.userId,
      title: item.title,
      description: item.description ?? null,
      assigneeId: item.assigneeId ?? null,
      dueDate: item.dueDate ?? null,
      status: 'todo',
      priority: 'medium',
    });
    if (task) {
      await linkActionItemToTask(actor.orgId, item.id, task.id);
    }
  } catch {
    return { error: 'Could not convert the action item to a task.' };
  }
  revalidatePath('/meetings');
  return { ok: true };
}
