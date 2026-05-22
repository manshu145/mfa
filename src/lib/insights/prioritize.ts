import 'server-only';

import { z } from 'zod';

import { generateTextWithFallback } from '@/src/lib/ai/fallback';
import {
  applyAiPriority,
  listAllOrgDependencies,
  listTasks,
  type ListTasksFilters,
} from '@/src/db/queries/tasks';

/**
 * Bulk task prioritisation. Given an org and a scope, build a JSON list of
 * tasks (id + minimal context + dependency edges), ask the AI for a
 * `{ranked: [...] }` response, validate with Zod, and write the score
 * back via `applyAiPriority`. The DB write loop is sequential rather than
 * parallel so we never exceed the connection pool.
 *
 * Failure modes:
 *  - If the AI returns malformed JSON or Zod fails, we fall back to a
 *    deterministic heuristic (overdue + priority weighting) so every task
 *    still gets a score and the request returns 200. The route handler
 *    surfaces the source via the response body.
 */

const aiTaskRankingSchema = z.object({
  ranked: z
    .array(
      z.object({
        id: z.string().uuid(),
        score: z.number().min(0).max(100),
        reason: z.string().min(1).max(500),
      }),
    )
    .max(200),
});

export const aiTaskRankingResponseSchema = aiTaskRankingSchema;
export type AiTaskRankingResponse = z.infer<typeof aiTaskRankingSchema>;

function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1].trim() : trimmed;
}

export function parseAiTaskRanking(raw: string): AiTaskRankingResponse {
  return aiTaskRankingSchema.parse(JSON.parse(stripFences(raw)));
}

const PRIORITY_WEIGHT: Record<string, number> = {
  urgent: 90,
  high: 70,
  medium: 50,
  low: 30,
};

/**
 * Deterministic fallback scorer used when the AI chain is unavailable.
 * Pure function: takes the same shape we feed the AI so it is unit
 * testable.
 */
export function heuristicScore(input: {
  status: string;
  priority: string;
  dueDate: string | null;
  todayIso: string;
  blockedByCount: number;
}): { score: number; reason: string } {
  if (input.status === 'done') {
    return { score: 5, reason: 'Already done.' };
  }
  let score = PRIORITY_WEIGHT[input.priority] ?? 50;
  const reasons: string[] = [`base from priority=${input.priority}`];
  if (input.dueDate) {
    const due = new Date(input.dueDate).getTime();
    const today = new Date(input.todayIso).getTime();
    const days = Math.round((due - today) / (24 * 60 * 60 * 1000));
    if (days < 0) {
      score += 25;
      reasons.push(`overdue by ${Math.abs(days)}d`);
    } else if (days <= 1) {
      score += 15;
      reasons.push('due within a day');
    } else if (days <= 3) {
      score += 8;
      reasons.push('due this week');
    }
  }
  if (input.blockedByCount > 0) {
    score -= Math.min(15, input.blockedByCount * 5);
    reasons.push(`blocked by ${input.blockedByCount} task(s)`);
  }
  if (input.status === 'in_progress') {
    score += 5;
    reasons.push('already in progress');
  }
  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    reason: reasons.join('; '),
  };
}

export type PrioritizeScope = 'all' | 'project' | 'mine';

export interface PrioritizeTasksInput {
  orgId: string;
  scope: PrioritizeScope;
  /** When scope='project'. */
  projectId?: string;
  /** When scope='mine'. */
  userId?: string;
  /** Optional org goals injected into the system prompt. */
  goals?: string[];
}

export interface PrioritizeTasksResult {
  updated: number;
  source: 'ai' | 'fallback';
  errors: number;
}

export async function prioritizeTasksForOrg(
  input: PrioritizeTasksInput,
): Promise<PrioritizeTasksResult> {
  const filters: ListTasksFilters = {};
  if (input.scope === 'project' && input.projectId) {
    filters.projectId = input.projectId;
  } else if (input.scope === 'mine' && input.userId) {
    filters.assigneeId = input.userId;
  }
  const taskRows = await listTasks(input.orgId, filters);
  if (taskRows.length === 0) {
    return { updated: 0, source: 'ai', errors: 0 };
  }

  const edges = await listAllOrgDependencies(input.orgId);
  const blockedByMap = new Map<string, number>();
  for (const e of edges) {
    blockedByMap.set(e.taskId, (blockedByMap.get(e.taskId) ?? 0) + 1);
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const promptTasks = taskRows.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description ?? null,
    dueDate: t.dueDate ? new Date(t.dueDate as unknown as Date).toISOString() : null,
    priority: t.priority,
    status: t.status,
    blockedByCount: blockedByMap.get(t.id) ?? 0,
  }));

  const system = [
    'You score tasks for prioritisation across an entire team.',
    'Return ONLY a JSON object of the form',
    '{ "ranked": Array<{ "id": uuid, "score": number 0..100, "reason": string }> }.',
    'Higher score = more urgent. Consider due-date proximity, current status, blocking dependencies,',
    'and the explicit `priority` field. Output one entry per input task. No extra text.',
  ].join(' ');
  const prompt = [
    `Today: ${todayIso}`,
    input.goals && input.goals.length > 0 ? `Org goals: ${input.goals.join('; ')}` : null,
    '',
    'Tasks:',
    JSON.stringify(promptTasks, null, 2),
    '',
    'Return the JSON object now.',
  ]
    .filter((x): x is string => x !== null)
    .join('\n');

  let scores: Map<string, { score: number; reason: string }>;
  let source: 'ai' | 'fallback' = 'ai';
  try {
    const { text } = await generateTextWithFallback({
      system,
      prompt,
      temperature: 0.1,
      maxTokens: 2_000,
    });
    const parsed = parseAiTaskRanking(text);
    scores = new Map(parsed.ranked.map((r) => [r.id, { score: r.score, reason: r.reason }]));
  } catch {
    source = 'fallback';
    scores = new Map(
      promptTasks.map((t) => [
        t.id,
        heuristicScore({
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate,
          todayIso,
          blockedByCount: t.blockedByCount,
        }),
      ]),
    );
  }

  // Backfill any missing tasks via heuristic so EVERY task in scope gets a
  // score, satisfying the FEAT-005 acceptance criterion.
  let updated = 0;
  let errors = 0;
  for (const t of promptTasks) {
    const existing = scores.get(t.id);
    const final =
      existing ??
      heuristicScore({
        status: t.status,
        priority: t.priority,
        dueDate: t.dueDate,
        todayIso,
        blockedByCount: t.blockedByCount,
      });
    try {
      await applyAiPriority(input.orgId, t.id, final.score, final.reason);
      updated += 1;
    } catch {
      errors += 1;
    }
  }

  return { updated, source, errors };
}
