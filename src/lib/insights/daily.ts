import 'server-only';

import { z } from 'zod';

import { generateTextWithFallback } from '@/src/lib/ai/fallback';
import { dailySummaryPrompt } from '@/src/lib/ai/prompts';
import {
  listCompletedTasksSince,
  listOpenHighPriorityTasks,
  listOverdueTasks,
} from '@/src/db/queries/tasks';
import { listMeetingsSince } from '@/src/db/queries/meetings';
import { getProfile } from '@/src/db/queries/profiles';
import {
  upsertDailySummary,
  type DailySummaryHighlight,
} from '@/src/db/queries/daily-summaries';

/**
 * Produces a personal daily digest for a single user inside a single org
 * and persists it to `daily_summaries` (unique on orgId+userId+date).
 *
 * Timezone strategy: we honour the user profile's `timezone` (IANA tz)
 * when present and default to 'UTC' otherwise. The `date` argument is
 * always the local date in that timezone, formatted as YYYY-MM-DD. The
 * cron route is responsible for computing the "today" string per user;
 * this function trusts the input.
 *
 * AI strategy: we let `generateTextWithFallback` walk the OpenAI ->
 * Anthropic -> Groq chain. If every provider fails (sandbox / quota
 * exhausted) we fall back to a deterministic local digest derived from
 * the same input data so the user still sees something useful and the
 * cron job remains idempotent.
 */
export interface BuildDailySummaryInput {
  orgId: string;
  userId: string;
  /** Local date in the user's timezone, YYYY-MM-DD. */
  date: string;
}

export interface BuildDailySummaryResult {
  summary: string;
  highlights: DailySummaryHighlight[];
  source: 'ai' | 'fallback';
  timezone: string;
}

const aiResponseSchema = z.object({
  summary: z.string().min(1),
  highlights: z
    .array(
      z.object({
        type: z.enum(['meeting', 'task', 'overdue', 'knowledge', 'note']),
        text: z.string().min(1),
      }),
    )
    .max(20),
});

export type DailySummaryAiResponse = z.infer<typeof aiResponseSchema>;

export const dailySummaryAiResponseSchema = aiResponseSchema;

function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;
  const m = trimmed.match(fenced);
  if (m) return m[1].trim();
  return trimmed;
}

function parseAiResponse(raw: string): DailySummaryAiResponse {
  const cleaned = stripFences(raw);
  const parsed = JSON.parse(cleaned);
  return aiResponseSchema.parse(parsed);
}

function buildLocalFallback(input: {
  meetings: { title: string; summary: string | null }[];
  completed: { title: string }[];
  overdue: { title: string; dueDate: Date | null }[];
  open: { title: string }[];
}): { summary: string; highlights: DailySummaryHighlight[] } {
  const lines: string[] = ['# Today at a glance'];
  if (input.meetings.length === 0 && input.completed.length === 0 && input.open.length === 0) {
    lines.push('Nothing logged in the last 24 hours yet.');
  } else {
    if (input.meetings.length > 0) {
      lines.push(`You had ${input.meetings.length} meeting(s) recently.`);
    }
    if (input.completed.length > 0) {
      lines.push(`You closed ${input.completed.length} task(s).`);
    }
    if (input.open.length > 0) {
      lines.push(`${input.open.length} high-priority task(s) are still open.`);
    }
    if (input.overdue.length > 0) {
      lines.push(`Heads up: ${input.overdue.length} overdue item(s) need attention.`);
    }
  }
  const highlights: DailySummaryHighlight[] = [
    ...input.meetings.slice(0, 3).map<DailySummaryHighlight>((m) => ({
      type: 'meeting',
      text: m.summary ? `${m.title}: ${m.summary.slice(0, 120)}` : m.title,
    })),
    ...input.completed.slice(0, 3).map<DailySummaryHighlight>((t) => ({
      type: 'task',
      text: `Closed: ${t.title}`,
    })),
    ...input.overdue.slice(0, 3).map<DailySummaryHighlight>((t) => ({
      type: 'overdue',
      text: `Overdue: ${t.title}`,
    })),
  ];
  return { summary: lines.join('\n'), highlights };
}

export async function buildDailySummary(
  input: BuildDailySummaryInput,
): Promise<BuildDailySummaryResult> {
  const profile = await getProfile(input.userId);
  const timezone = profile?.timezone ?? 'UTC';

  // 24-hour lookback. We compute the cut-off in UTC because the database
  // stores timestamps in UTC; the per-user date string is purely a label.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const asOf = new Date();

  const [meetingsRows, completedRows, overdueRows, openRows] = await Promise.all([
    listMeetingsSince(input.orgId, since),
    listCompletedTasksSince(input.orgId, since, input.userId),
    listOverdueTasks(input.orgId, asOf, input.userId),
    listOpenHighPriorityTasks(input.orgId, input.userId),
  ]);

  const meetings = meetingsRows.map((m) => ({ title: m.title, summary: m.summary ?? null }));
  const completed = completedRows.map((t) => ({ title: t.title }));
  const overdue = overdueRows.map((t) => ({ title: t.title, dueDate: t.dueDate ?? null }));
  const open = openRows.map((t) => ({ title: t.title }));

  const { system, prompt } = dailySummaryPrompt({
    user: { fullName: profile?.fullName ?? null, timezone },
    date: input.date,
    meetings,
    completedTasks: completed,
    overdueTasks: overdue.map((o) => ({
      title: o.title,
      dueDate: o.dueDate ? o.dueDate.toISOString() : null,
    })),
    knowledgeAdditions: [],
  });

  // Wrap the prompt with a JSON instruction so we can parse it.
  const jsonPrompt = [
    prompt,
    '',
    'Return ONLY a JSON object matching this TypeScript shape, no Markdown fences:',
    '{ "summary": string, "highlights": Array<{ "type": "meeting" | "task" | "overdue" | "knowledge" | "note", "text": string }> }',
  ].join('\n');

  let summary = '';
  let highlights: DailySummaryHighlight[] = [];
  let source: 'ai' | 'fallback' = 'fallback';

  try {
    const { text } = await generateTextWithFallback({
      system,
      prompt: jsonPrompt,
      temperature: 0.4,
      maxTokens: 800,
    });
    const parsed = parseAiResponse(text);
    summary = parsed.summary;
    highlights = parsed.highlights;
    source = 'ai';
  } catch {
    const fallback = buildLocalFallback({ meetings, completed, overdue, open });
    summary = fallback.summary;
    highlights = fallback.highlights;
    source = 'fallback';
  }

  await upsertDailySummary({
    orgId: input.orgId,
    userId: input.userId,
    date: input.date,
    summary,
    highlights,
  });

  return { summary, highlights, source, timezone };
}

/**
 * Format a Date as a YYYY-MM-DD string in the given IANA timezone. Uses
 * Intl.DateTimeFormat which is built-in to Node 22 and the browser. Falls
 * back to UTC if the timezone is unknown.
 */
export function formatLocalDate(date: Date, timezone: string): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
}
