import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Behavioural test for replaceMeetingActionItems: a meeting reprocess
 * must NOT duplicate auto-generated action items, but it MUST keep
 * action items that were already converted to a task (linked_task_id
 * is non-null).
 */

const state = vi.hoisted(() => ({
  // The list of stored action_items keyed by id.
  rows: new Map<string, { id: string; meetingId: string; orgId: string; title: string; linkedTaskId: string | null }>(),
  // owning meeting check returns this.
  owning: [{ id: 'meeting-1' }] as { id: string }[],
  // captured operation log in order
  ops: [] as string[],
  nextId: 1,
}));

const dbMock = vi.hoisted(() => ({
  select: () => ({
    from: () => ({
      where: () => ({
        limit: async () => state.owning,
      }),
    }),
  }),
  transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      // Inside the tx the production code now calls `tx.select(...).from(...).where(...)`
      // (no `.limit`) to read the surviving linked rows BEFORE the delete.
      select: (_cols: unknown) => ({
        from: () => ({
          where: async () => {
            state.ops.push('select-linked');
            return [...state.rows.values()]
              .filter((r) => r.linkedTaskId != null)
              .map((r) => ({ title: r.title }));
          },
        }),
      }),
      delete: () => ({
        where: async () => {
          state.ops.push('delete-unlinked');
          for (const [id, row] of state.rows) {
            if (row.linkedTaskId == null) state.rows.delete(id);
          }
          return [];
        },
      }),
      insert: () => ({
        values: (values: { meetingId: string; orgId: string; title: string }[]) => ({
          returning: async () => {
            state.ops.push(`insert:${values.length}`);
            const out = values.map((v) => {
              const id = `row-${state.nextId++}`;
              state.rows.set(id, { ...v, id, linkedTaskId: null });
              return { ...v, id };
            });
            return out;
          },
        }),
      }),
    };
    return cb(tx);
  },
}));

vi.mock('@/src/db', () => ({ getDb: () => dbMock }));

import { replaceMeetingActionItems } from '@/src/db/queries/meetings';

beforeEach(() => {
  state.rows = new Map();
  state.owning = [{ id: 'meeting-1' }];
  state.ops = [];
  state.nextId = 1;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('replaceMeetingActionItems', () => {
  it('throws when the meeting does not belong to the org', async () => {
    state.owning = [];
    await expect(
      replaceMeetingActionItems('org-1', 'meeting-1', [{ title: 'X' }]),
    ).rejects.toThrow(/not found in this organization/);
    expect(state.rows.size).toBe(0);
  });

  it('inserts the new batch when there are no existing rows (still runs delete first)', async () => {
    const inserted = await replaceMeetingActionItems('org-1', 'meeting-1', [
      { title: 'Send notes' },
      { title: 'Book room' },
    ]);
    expect(inserted).toHaveLength(2);
    expect(state.ops).toEqual(['select-linked', 'delete-unlinked', 'insert:2']);
  });

  it('removes prior un-linked rows before inserting the new batch (no duplicates on retry)', async () => {
    // Pre-existing un-linked rows from a previous run.
    state.rows.set('old-1', {
      id: 'old-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Old: Send notes',
      linkedTaskId: null,
    });
    state.rows.set('old-2', {
      id: 'old-2',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Old: Book room',
      linkedTaskId: null,
    });

    await replaceMeetingActionItems('org-1', 'meeting-1', [
      { title: 'New: Send notes' },
      { title: 'New: Book room' },
    ]);

    // Old rows are gone.
    expect(state.rows.has('old-1')).toBe(false);
    expect(state.rows.has('old-2')).toBe(false);
    // Two new rows present.
    expect([...state.rows.values()].map((r) => r.title)).toEqual([
      'New: Send notes',
      'New: Book room',
    ]);
  });

  it('preserves rows that have been linked to a task', async () => {
    state.rows.set('linked-1', {
      id: 'linked-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Already converted to task',
      linkedTaskId: 'task-abc',
    });
    state.rows.set('unlinked-1', {
      id: 'unlinked-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Will get replaced',
      linkedTaskId: null,
    });

    await replaceMeetingActionItems('org-1', 'meeting-1', [
      { title: 'Fresh action item' },
    ]);

    // The linked row survives; the unlinked one was replaced.
    expect(state.rows.has('linked-1')).toBe(true);
    expect(state.rows.has('unlinked-1')).toBe(false);
    expect([...state.rows.values()].some((r) => r.title === 'Fresh action item')).toBe(
      true,
    );
  });

  it('with empty items[] only removes existing un-linked rows and inserts nothing', async () => {
    state.rows.set('old-1', {
      id: 'old-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Junk',
      linkedTaskId: null,
    });
    const result = await replaceMeetingActionItems('org-1', 'meeting-1', []);
    expect(result).toEqual([]);
    expect(state.rows.has('old-1')).toBe(false);
    expect(state.ops).toEqual(['select-linked', 'delete-unlinked']);
  });

  it('dedupes the new batch against surviving linked rows by lower(trim(title))', async () => {
    // A previous extraction produced "Schedule call with Bob", which the
    // user converted to a task. linkedTaskId is now set so the row stays.
    state.rows.set('linked-1', {
      id: 'linked-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Schedule call with Bob',
      linkedTaskId: 'task-bob',
    });
    // Plus an un-linked stale row that the delete should sweep away.
    state.rows.set('stale-1', {
      id: 'stale-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Old: irrelevant',
      linkedTaskId: null,
    });

    // The AI re-extracts the same item with case / whitespace variation,
    // plus a brand-new item.
    const inserted = await replaceMeetingActionItems('org-1', 'meeting-1', [
      { title: '  schedule CALL with Bob  ' },
      { title: 'Send draft to Alice' },
    ]);

    // Only the brand-new item survives the dedup filter.
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.title).toBe('Send draft to Alice');
    expect(state.ops).toEqual(['select-linked', 'delete-unlinked', 'insert:1']);
    // The linked row is still present.
    expect(state.rows.has('linked-1')).toBe(true);
    // The stale un-linked row was swept by the delete.
    expect(state.rows.has('stale-1')).toBe(false);
    // Final visible titles: linked + one new (no dup of "Schedule call with Bob").
    const titles = [...state.rows.values()]
      .map((r) => r.title.trim().toLowerCase())
      .sort();
    expect(titles).toEqual(['schedule call with bob', 'send draft to alice']);
  });

  it('skips insert entirely when every batch row collides with a linked row', async () => {
    state.rows.set('linked-1', {
      id: 'linked-1',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Send notes',
      linkedTaskId: 'task-a',
    });
    state.rows.set('linked-2', {
      id: 'linked-2',
      meetingId: 'meeting-1',
      orgId: 'org-1',
      title: 'Book room',
      linkedTaskId: 'task-b',
    });

    const inserted = await replaceMeetingActionItems('org-1', 'meeting-1', [
      { title: 'send notes' },
      { title: 'BOOK ROOM' },
    ]);

    expect(inserted).toEqual([]);
    expect(state.ops).toEqual(['select-linked', 'delete-unlinked']);
    // Both linked rows still present, no new rows inserted.
    expect(state.rows.size).toBe(2);
  });
});
