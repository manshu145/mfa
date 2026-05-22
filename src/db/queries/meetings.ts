import 'server-only';

import { and, asc, desc, eq, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import {
  actionItems,
  meetings,
  transcriptSegments,
  type actionItemStatusEnum,
  type meetingStatusEnum,
} from '@/src/db/schema';

/**
 * All functions in this file scope every read and write by `orgId`. Callers
 * must therefore resolve the active org for the current Supabase user (via
 * `assertCanAccessOrg`) before invoking these queries.
 *
 * The orgId scoping is defense-in-depth: even if a caller forgot to check
 * RBAC, the SQL would still refuse to return rows from another tenant.
 */

export type MeetingStatus = (typeof meetingStatusEnum.enumValues)[number];
export type ActionItemStatus = (typeof actionItemStatusEnum.enumValues)[number];

export interface NewMeetingInput {
  orgId: string;
  createdBy: string;
  title: string;
  audioUrl?: string | null;
  status?: MeetingStatus;
}

export async function createMeeting(input: NewMeetingInput) {
  const db = getDb();
  const [row] = await db
    .insert(meetings)
    .values({
      orgId: input.orgId,
      createdBy: input.createdBy,
      title: input.title,
      audioUrl: input.audioUrl ?? null,
      status: input.status ?? 'pending',
    })
    .returning();
  return row;
}

/** Org-scoped fetch. Returns undefined when the row does not belong to orgId. */
export async function getMeetingById(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(meetings)
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, id)))
    .limit(1);
  return row;
}

export interface ListMeetingsOpts {
  page?: number;
  pageSize?: number;
}

export async function listMeetings(orgId: string, opts: ListMeetingsOpts = {}) {
  const db = getDb();
  const pageSize = Math.min(Math.max(opts.pageSize ?? 20, 1), 100);
  const page = Math.max(opts.page ?? 1, 1);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select()
    .from(meetings)
    .where(eq(meetings.orgId, orgId))
    .orderBy(desc(meetings.createdAt))
    .limit(pageSize)
    .offset(offset);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(meetings)
    .where(eq(meetings.orgId, orgId));

  return { rows, page, pageSize, total: Number(count ?? 0) };
}

export async function listMeetingsSince(orgId: string, since: Date) {
  const db = getDb();
  return db
    .select()
    .from(meetings)
    .where(and(eq(meetings.orgId, orgId), sql`${meetings.createdAt} >= ${since}`))
    .orderBy(desc(meetings.createdAt))
    .limit(50);
}

export async function updateMeetingStatus(
  orgId: string,
  id: string,
  status: MeetingStatus,
) {
  const db = getDb();
  const [row] = await db
    .update(meetings)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, id)))
    .returning();
  return row;
}

export async function updateMeetingSummary(
  orgId: string,
  id: string,
  summary: string,
) {
  const db = getDb();
  const [row] = await db
    .update(meetings)
    .set({ summary, updatedAt: new Date() })
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, id)))
    .returning();
  return row;
}

export interface NewSegment {
  speaker?: string;
  startMs: number;
  endMs: number;
  text: string;
  idx: number;
}

export async function addTranscriptSegments(
  orgId: string,
  meetingId: string,
  segments: NewSegment[],
) {
  if (segments.length === 0) return [];
  const db = getDb();

  // Validate the meeting belongs to orgId before inserting children.
  const owning = await db
    .select({ id: meetings.id })
    .from(meetings)
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, meetingId)))
    .limit(1);
  if (owning.length === 0) {
    throw new Error('Meeting not found in this organization.');
  }

  const inserted = await db
    .insert(transcriptSegments)
    .values(
      segments.map((s) => ({
        meetingId,
        speaker: s.speaker ?? 'Unknown',
        startMs: s.startMs,
        endMs: s.endMs,
        text: s.text,
        idx: s.idx,
      })),
    )
    .returning();
  return inserted;
}

export async function getTranscript(orgId: string, meetingId: string) {
  const db = getDb();
  // Inner-join scope by orgId via the parent meeting. We do this with a
  // composed subquery instead of a join so the WHERE clause stays explicit.
  const owning = await db
    .select({ id: meetings.id })
    .from(meetings)
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, meetingId)))
    .limit(1);
  if (owning.length === 0) return [];
  return db
    .select()
    .from(transcriptSegments)
    .where(eq(transcriptSegments.meetingId, meetingId))
    .orderBy(asc(transcriptSegments.idx));
}

export interface NewActionItem {
  title: string;
  description?: string | null;
  assigneeHint?: string | null;
  dueDate?: Date | null;
}

/**
 * Replace the meeting's auto-generated action items with a fresh batch.
 *
 * Reprocessing a meeting (which the detail page can trigger any time the
 * status reads `pending` or `summarizing`) used to call `addActionItems`
 * unconditionally and produce duplicates. We now delete the existing
 * un-linked rows for the meeting first and then insert the new batch in
 * a single transaction. Rows whose `linked_task_id` is set are preserved
 * so converting an action item to a task and reprocessing the meeting
 * does not orphan the task or the link.
 *
 * Linked-row dedup: the AI may re-extract a sentence whose original
 * extraction was already converted to a task. Without dedup we would
 * preserve the linked row and insert a fresh un-linked twin with the
 * same title, leaving two rows for the same action visible in the UI.
 * We compute `lower(trim(title))` of the surviving linked rows for this
 * meeting and skip any new batch row whose normalised title matches.
 */
export async function replaceMeetingActionItems(
  orgId: string,
  meetingId: string,
  items: NewActionItem[],
) {
  const db = getDb();
  // Validate the meeting belongs to orgId before touching any rows.
  const owning = await db
    .select({ id: meetings.id })
    .from(meetings)
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, meetingId)))
    .limit(1);
  if (owning.length === 0) {
    throw new Error('Meeting not found in this organization.');
  }

  return db.transaction(async (tx) => {
    // Capture surviving linked-row titles BEFORE the delete so we can
    // dedupe the new batch against them. The delete only removes rows
    // where `linked_task_id IS NULL`, so any row returned here is one
    // we will keep around.
    const linkedRows = await tx
      .select({ title: actionItems.title })
      .from(actionItems)
      .where(
        and(
          eq(actionItems.orgId, orgId),
          eq(actionItems.meetingId, meetingId),
          sql`${actionItems.linkedTaskId} is not null`,
        ),
      );
    const linkedTitleSet = new Set(
      linkedRows.map((r) => r.title.trim().toLowerCase()),
    );

    // Drop any un-linked auto-generated rows for this meeting. Linked
    // ones are kept so they continue to point at their task.
    await tx
      .delete(actionItems)
      .where(
        and(
          eq(actionItems.orgId, orgId),
          eq(actionItems.meetingId, meetingId),
          sql`${actionItems.linkedTaskId} is null`,
        ),
      );

    // Filter out batch rows whose normalised title matches a surviving
    // linked row. This is the linked-row dedup that prevents visible
    // duplicates after reprocess + previous task-conversion.
    const filtered = items.filter(
      (it) => !linkedTitleSet.has(it.title.trim().toLowerCase()),
    );

    if (filtered.length === 0) return [];

    const inserted = await tx
      .insert(actionItems)
      .values(
        filtered.map((it) => ({
          meetingId,
          orgId,
          title: it.title,
          description: it.description ?? null,
          dueDate: it.dueDate ?? null,
        })),
      )
      .returning();
    return inserted;
  });
}

export async function addActionItems(
  orgId: string,
  meetingId: string,
  items: NewActionItem[],
) {
  if (items.length === 0) return [];
  const db = getDb();

  // Validate the meeting belongs to orgId before inserting.
  const owning = await db
    .select({ id: meetings.id })
    .from(meetings)
    .where(and(eq(meetings.orgId, orgId), eq(meetings.id, meetingId)))
    .limit(1);
  if (owning.length === 0) {
    throw new Error('Meeting not found in this organization.');
  }

  const inserted = await db
    .insert(actionItems)
    .values(
      items.map((it) => ({
        meetingId,
        orgId,
        title: it.title,
        description: it.description ?? null,
        dueDate: it.dueDate ?? null,
      })),
    )
    .returning();
  return inserted;
}

export interface ListActionItemsFilters {
  meetingId?: string;
  status?: ActionItemStatus;
  assigneeId?: string;
}

export async function listActionItems(orgId: string, filters: ListActionItemsFilters = {}) {
  const db = getDb();
  const conditions = [eq(actionItems.orgId, orgId)];
  if (filters.meetingId) conditions.push(eq(actionItems.meetingId, filters.meetingId));
  if (filters.status) conditions.push(eq(actionItems.status, filters.status));
  if (filters.assigneeId) conditions.push(eq(actionItems.assigneeId, filters.assigneeId));

  return db
    .select()
    .from(actionItems)
    .where(and(...conditions))
    .orderBy(desc(actionItems.createdAt));
}

export async function markActionItemDone(
  orgId: string,
  id: string,
  done: boolean,
) {
  const db = getDb();
  const [row] = await db
    .update(actionItems)
    .set({ status: done ? 'done' : 'open' })
    .where(and(eq(actionItems.orgId, orgId), eq(actionItems.id, id)))
    .returning();
  return row;
}

export async function linkActionItemToTask(
  orgId: string,
  id: string,
  taskId: string,
) {
  const db = getDb();
  const [row] = await db
    .update(actionItems)
    .set({ linkedTaskId: taskId })
    .where(and(eq(actionItems.orgId, orgId), eq(actionItems.id, id)))
    .returning();
  return row;
}
