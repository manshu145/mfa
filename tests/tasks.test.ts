import { describe, expect, it, vi } from 'vitest';

import { detectDependencyCycle } from '@/src/lib/tasks/cycle';
import {
  aiTaskRankingResponseSchema,
  heuristicScore,
  parseAiTaskRanking,
} from '@/src/lib/insights/prioritize';

const fallbackMock = vi.hoisted(() => ({ generateTextWithFallback: vi.fn() }));
const tasksQueryMock = vi.hoisted(() => ({
  listTasks: vi.fn(),
  listAllOrgDependencies: vi.fn(async () => []),
  applyAiPriority: vi.fn(async () => undefined),
  addDependency: vi.fn(),
}));

vi.mock('@/src/lib/ai/fallback', () => fallbackMock);
vi.mock('@/src/db/queries/tasks', () => tasksQueryMock);

import { prioritizeTasksForOrg } from '@/src/lib/insights/prioritize';

describe('detectDependencyCycle', () => {
  it('detects the trivial self-cycle', () => {
    expect(detectDependencyCycle('A', 'A', [])).toBe(true);
  });

  it('detects a 2-cycle: A blocks B and we now want B to block A', () => {
    const edges = [{ taskId: 'A', dependsOnId: 'B' }];
    expect(detectDependencyCycle('B', 'A', edges)).toBe(true);
  });

  it('detects a 3-cycle: A->B->C, adding C->A is a cycle', () => {
    const edges = [
      { taskId: 'A', dependsOnId: 'B' },
      { taskId: 'B', dependsOnId: 'C' },
    ];
    expect(detectDependencyCycle('C', 'A', edges)).toBe(true);
  });

  it('allows a non-cyclic dependency in a DAG', () => {
    const edges = [{ taskId: 'A', dependsOnId: 'B' }];
    expect(detectDependencyCycle('A', 'C', edges)).toBe(false);
    expect(detectDependencyCycle('D', 'B', edges)).toBe(false);
  });

  it('handles disconnected components', () => {
    const edges = [
      { taskId: 'A', dependsOnId: 'B' },
      { taskId: 'X', dependsOnId: 'Y' },
    ];
    expect(detectDependencyCycle('A', 'Y', edges)).toBe(false);
    expect(detectDependencyCycle('Y', 'X', edges)).toBe(true);
  });
});

describe('heuristicScore', () => {
  const today = '2025-03-15';

  it('marks done tasks as low-score', () => {
    const r = heuristicScore({
      status: 'done',
      priority: 'urgent',
      dueDate: null,
      todayIso: today,
      blockedByCount: 0,
    });
    expect(r.score).toBeLessThanOrEqual(10);
  });

  it('boosts overdue tasks', () => {
    const r = heuristicScore({
      status: 'todo',
      priority: 'medium',
      dueDate: '2025-03-10',
      todayIso: today,
      blockedByCount: 0,
    });
    expect(r.score).toBeGreaterThan(60);
    expect(r.reason).toContain('overdue');
  });

  it('penalises tasks with many blockers', () => {
    const blocked = heuristicScore({
      status: 'todo',
      priority: 'high',
      dueDate: null,
      todayIso: today,
      blockedByCount: 3,
    });
    const unblocked = heuristicScore({
      status: 'todo',
      priority: 'high',
      dueDate: null,
      todayIso: today,
      blockedByCount: 0,
    });
    expect(blocked.score).toBeLessThan(unblocked.score);
  });

  it('clamps scores to 0..100', () => {
    const r = heuristicScore({
      status: 'in_progress',
      priority: 'urgent',
      dueDate: '2020-01-01',
      todayIso: today,
      blockedByCount: 0,
    });
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.score).toBeGreaterThanOrEqual(0);
  });
});

describe('aiTaskRankingResponseSchema', () => {
  it('accepts a valid ranking payload', () => {
    const r = aiTaskRankingResponseSchema.parse({
      ranked: [
        {
          id: '00000000-0000-0000-0000-000000000001',
          score: 87,
          reason: 'Overdue and high priority.',
        },
      ],
    });
    expect(r.ranked).toHaveLength(1);
  });

  it('rejects scores out of range', () => {
    const r = aiTaskRankingResponseSchema.safeParse({
      ranked: [
        {
          id: '00000000-0000-0000-0000-000000000001',
          score: 200,
          reason: 'too high',
        },
      ],
    });
    expect(r.success).toBe(false);
  });
});

describe('parseAiTaskRanking', () => {
  it('strips ```json fences', () => {
    const raw =
      '```json\n{"ranked":[{"id":"00000000-0000-0000-0000-000000000001","score":50,"reason":"x"}]}\n```';
    const r = parseAiTaskRanking(raw);
    expect(r.ranked[0].score).toBe(50);
  });
});

describe('prioritizeTasksForOrg', () => {
  it('writes aiPriorityScore + aiPriorityReason for each task in scope', async () => {
    tasksQueryMock.listTasks.mockResolvedValueOnce([
      {
        id: '00000000-0000-0000-0000-000000000001',
        title: 'A',
        description: null,
        dueDate: null,
        priority: 'medium',
        status: 'todo',
      },
      {
        id: '00000000-0000-0000-0000-000000000002',
        title: 'B',
        description: null,
        dueDate: null,
        priority: 'high',
        status: 'in_progress',
      },
    ]);

    fallbackMock.generateTextWithFallback.mockResolvedValueOnce({
      text: JSON.stringify({
        ranked: [
          {
            id: '00000000-0000-0000-0000-000000000001',
            score: 42,
            reason: 'Low urgency',
          },
          {
            id: '00000000-0000-0000-0000-000000000002',
            score: 81,
            reason: 'In progress and high priority',
          },
        ],
      }),
      providerUsed: 'openai',
      attempts: [],
    });

    const result = await prioritizeTasksForOrg({ orgId: 'o', scope: 'all' });
    expect(result.updated).toBe(2);
    expect(result.source).toBe('ai');
    expect(tasksQueryMock.applyAiPriority).toHaveBeenCalledTimes(2);
    expect(tasksQueryMock.applyAiPriority).toHaveBeenCalledWith(
      'o',
      '00000000-0000-0000-0000-000000000001',
      42,
      'Low urgency',
    );
  });

  it('falls back to the heuristic when the AI chain fails', async () => {
    tasksQueryMock.listTasks.mockResolvedValueOnce([
      {
        id: '00000000-0000-0000-0000-000000000001',
        title: 'A',
        description: null,
        dueDate: null,
        priority: 'urgent',
        status: 'todo',
      },
    ]);
    fallbackMock.generateTextWithFallback.mockRejectedValueOnce(new Error('boom'));
    const result = await prioritizeTasksForOrg({ orgId: 'o', scope: 'all' });
    expect(result.source).toBe('fallback');
    expect(result.updated).toBe(1);
    expect(tasksQueryMock.applyAiPriority).toHaveBeenCalledWith(
      'o',
      '00000000-0000-0000-0000-000000000001',
      expect.any(Number),
      expect.any(String),
    );
  });
});
