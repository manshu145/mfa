import { describe, expect, it, vi } from 'vitest';

import { dailySummaryPrompt } from '@/src/lib/ai/prompts';
import { dailySummaryAiResponseSchema } from '@/src/lib/insights/daily';

const fallbackMock = vi.hoisted(() => ({ generateTextWithFallback: vi.fn() }));
const queriesTasksMock = vi.hoisted(() => ({
  listCompletedTasksSince: vi.fn(async () => []),
  listOpenHighPriorityTasks: vi.fn(async () => []),
  listOverdueTasks: vi.fn(async () => []),
}));
const queriesMeetingsMock = vi.hoisted(() => ({ listMeetingsSince: vi.fn(async () => []) }));
const queriesProfilesMock = vi.hoisted(() => ({
  getProfile: vi.fn(async () => null as null | { id: string; timezone: string; fullName: string | null }),
}));
const queriesDailySummariesMock = vi.hoisted(() => ({
  upsertDailySummary: vi.fn(async (i) => ({ ...i, id: 'sum-1' })),
}));

vi.mock('@/src/lib/ai/fallback', () => fallbackMock);
vi.mock('@/src/db/queries/tasks', () => queriesTasksMock);
vi.mock('@/src/db/queries/meetings', () => queriesMeetingsMock);
vi.mock('@/src/db/queries/profiles', () => queriesProfilesMock);
vi.mock('@/src/db/queries/daily-summaries', () => queriesDailySummariesMock);

import { buildDailySummary, formatLocalDate } from '@/src/lib/insights/daily';

describe('dailySummaryPrompt', () => {
  it('includes all the structured sections', () => {
    const built = dailySummaryPrompt({
      user: { fullName: 'Alex', timezone: 'America/Los_Angeles' },
      date: '2025-01-15',
      meetings: [{ title: 'Standup', summary: 'Bob shipped the indexer.' }],
      completedTasks: [{ title: 'Ship indexer' }],
      overdueTasks: [{ title: 'Renew domain', dueDate: '2025-01-10' }],
      knowledgeAdditions: [],
    });
    expect(built.system).toContain('factual');
    expect(built.prompt).toContain('Date: 2025-01-15');
    expect(built.prompt).toContain('Reader: Alex (America/Los_Angeles)');
    expect(built.prompt).toContain('Standup');
    expect(built.prompt).toContain('Ship indexer');
    expect(built.prompt).toContain('Renew domain');
  });

  it('produces a deterministic snapshot for an empty input', () => {
    const built = dailySummaryPrompt({
      user: { fullName: null, timezone: null },
      date: '2025-01-01',
      meetings: [],
      completedTasks: [],
      overdueTasks: [],
      knowledgeAdditions: [],
    });
    expect(built.prompt).toMatchInlineSnapshot(`
      "Date: 2025-01-01
      Reader: team member

      Meetings:
      (none)

      Completed tasks:
      (none)

      Overdue tasks:
      (none)

      Knowledge added today:
      (none)

      Write the digest now."
    `);
  });
});

describe('dailySummaryAiResponseSchema', () => {
  it('accepts a well-formed AI payload', () => {
    const parsed = dailySummaryAiResponseSchema.parse({
      summary: 'You shipped the indexer and have 2 overdue items.',
      highlights: [
        { type: 'task', text: 'Closed: Ship indexer' },
        { type: 'overdue', text: 'Overdue: Renew domain' },
      ],
    });
    expect(parsed.summary.length).toBeGreaterThan(0);
    expect(parsed.highlights).toHaveLength(2);
  });

  it('rejects responses with bad highlight types', () => {
    const r = dailySummaryAiResponseSchema.safeParse({
      summary: 'ok',
      highlights: [{ type: 'spam', text: 'nope' }],
    });
    expect(r.success).toBe(false);
  });

  it('rejects responses missing the summary', () => {
    const r = dailySummaryAiResponseSchema.safeParse({ highlights: [] });
    expect(r.success).toBe(false);
  });
});

describe('formatLocalDate', () => {
  it('formats a UTC date as YYYY-MM-DD', () => {
    const d = new Date('2025-03-15T12:00:00Z');
    expect(formatLocalDate(d, 'UTC')).toBe('2025-03-15');
  });

  it('rolls over the date in a behind-UTC timezone', () => {
    // 2025-03-15T03:00:00Z is still 2025-03-14 in Los Angeles (UTC-7/8).
    const d = new Date('2025-03-15T03:00:00Z');
    expect(formatLocalDate(d, 'America/Los_Angeles')).toBe('2025-03-14');
  });

  it('falls back to UTC for unknown timezones', () => {
    const d = new Date('2025-03-15T12:00:00Z');
    expect(formatLocalDate(d, 'Not/Real')).toBe('2025-03-15');
  });
});

describe('buildDailySummary', () => {
  it('parses an AI JSON response and persists it', async () => {
    fallbackMock.generateTextWithFallback.mockResolvedValueOnce({
      text: JSON.stringify({
        summary: 'Two highlights today.',
        highlights: [
          { type: 'meeting', text: 'Standup' },
          { type: 'task', text: 'Closed bug 42' },
        ],
      }),
      providerUsed: 'openai',
      attempts: [],
    });
    queriesProfilesMock.getProfile.mockResolvedValueOnce({
      id: 'u',
      timezone: 'UTC',
      fullName: null,
    });

    const result = await buildDailySummary({
      orgId: 'org-1',
      userId: 'u',
      date: '2025-01-15',
    });
    expect(result.source).toBe('ai');
    expect(result.summary).toContain('highlights');
    expect(result.highlights).toHaveLength(2);
    expect(queriesDailySummariesMock.upsertDailySummary).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        userId: 'u',
        date: '2025-01-15',
      }),
    );
  });

  it('falls back to a deterministic local digest when the AI chain fails', async () => {
    fallbackMock.generateTextWithFallback.mockRejectedValueOnce(new Error('all providers down'));
    queriesProfilesMock.getProfile.mockResolvedValueOnce(null);
    queriesMeetingsMock.listMeetingsSince.mockResolvedValueOnce([
      { title: 'Standup', summary: 'Recap' } as never,
    ]);
    queriesTasksMock.listCompletedTasksSince.mockResolvedValueOnce([
      { title: 'Closed bug 42' } as never,
    ]);

    const result = await buildDailySummary({ orgId: 'o', userId: 'u', date: '2025-01-16' });
    expect(result.source).toBe('fallback');
    expect(result.summary).toContain('Today at a glance');
    expect(result.highlights.some((h) => h.type === 'task')).toBe(true);
  });
});
