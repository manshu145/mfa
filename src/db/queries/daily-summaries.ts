import 'server-only';

import { and, desc, eq, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { dailySummaries } from '@/src/db/schema';

/**
 * Org-scoped read/write for daily summaries. The unique constraint on
 * (orgId, userId, date) is enforced at the database level; we use ON
 * CONFLICT DO UPDATE so re-running the cron for the same date refreshes
 * the row instead of erroring.
 */

export interface DailySummaryHighlight {
  type: 'meeting' | 'task' | 'overdue' | 'knowledge' | 'note';
  text: string;
}

export interface UpsertDailySummaryInput {
  orgId: string;
  userId: string;
  date: string; // YYYY-MM-DD
  summary: string;
  highlights: DailySummaryHighlight[];
}

export async function upsertDailySummary(input: UpsertDailySummaryInput) {
  const db = getDb();
  const [row] = await db
    .insert(dailySummaries)
    .values({
      orgId: input.orgId,
      userId: input.userId,
      date: input.date,
      summary: input.summary,
      highlights: input.highlights,
    })
    .onConflictDoUpdate({
      target: [dailySummaries.orgId, dailySummaries.userId, dailySummaries.date],
      set: {
        summary: input.summary,
        highlights: input.highlights,
      },
    })
    .returning();
  return row;
}

export async function getDailySummary(orgId: string, userId: string, date: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(dailySummaries)
    .where(
      and(
        eq(dailySummaries.orgId, orgId),
        eq(dailySummaries.userId, userId),
        eq(dailySummaries.date, date),
      ),
    )
    .limit(1);
  return row;
}

export async function getLatestDailySummary(orgId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(dailySummaries)
    .where(and(eq(dailySummaries.orgId, orgId), eq(dailySummaries.userId, userId)))
    .orderBy(desc(dailySummaries.date))
    .limit(1);
  return row;
}

export async function countSummariesForDate(date: string) {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dailySummaries)
    .where(eq(dailySummaries.date, date));
  return Number(count ?? 0);
}
