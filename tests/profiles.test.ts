import { describe, expect, it, vi } from 'vitest';

/**
 * The on-conflict shape recorded by the mock so the test can assert
 * which fields the upsert tries to overwrite. The acceptInviteAction
 * commonly calls `upsertProfile({ id })` with no `fullName`/`avatarUrl`
 * because Supabase user_metadata is typically empty after email/password
 * sign up; that call must NOT clobber a previously stored display name.
 */
const captured = vi.hoisted(() => ({
  insertRow: null as Record<string, unknown> | null,
  setClause: null as Record<string, unknown> | null,
}));

const dbMock = vi.hoisted(() => ({
  insert: () => ({
    values: (row: Record<string, unknown>) => {
      captured.insertRow = row;
      return {
        onConflictDoUpdate: ({ set }: { set: Record<string, unknown> }) => {
          captured.setClause = set;
          return {
            returning: async () => [{ id: row.id }],
          };
        },
      };
    },
  }),
}));

vi.mock('@/src/db', () => ({ getDb: () => dbMock }));

import { upsertProfile } from '@/src/db/queries/profiles';

describe('upsertProfile', () => {
  it('does not touch fullName/avatarUrl when the caller does not supply them', async () => {
    captured.insertRow = null;
    captured.setClause = null;
    await upsertProfile({ id: 'user-1' });
    expect(captured.insertRow).toBeTruthy();
    // The insert payload must not carry fullName/avatarUrl when the caller
    // didn't supply them. (Their absence + the coalesce in the SET clause
    // is what preserves prior values.)
    expect(Object.prototype.hasOwnProperty.call(captured.insertRow!, 'fullName')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(captured.insertRow!, 'avatarUrl')).toBe(false);
    // The SET clause must not contain fullName/avatarUrl either.
    expect(Object.prototype.hasOwnProperty.call(captured.setClause!, 'fullName')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(captured.setClause!, 'avatarUrl')).toBe(false);
  });

  it('writes fullName when the caller supplies a value', async () => {
    captured.insertRow = null;
    captured.setClause = null;
    await upsertProfile({ id: 'user-1', fullName: 'Ada' });
    expect(captured.insertRow!.fullName).toBe('Ada');
    // SET must include fullName (as a coalesce(excluded, profiles) SQL
    // fragment we cannot easily introspect; it's enough to know the key
    // is present so the column gets touched on conflict).
    expect(Object.prototype.hasOwnProperty.call(captured.setClause!, 'fullName')).toBe(true);
  });

  it('writes an explicit null when the caller passes fullName: null', async () => {
    captured.insertRow = null;
    captured.setClause = null;
    await upsertProfile({ id: 'user-1', fullName: null });
    // null counts as "supplied"; the caller is explicitly asking for the
    // field to be emptied. We still touch the column on conflict.
    expect(captured.insertRow!.fullName).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(captured.setClause!, 'fullName')).toBe(true);
  });

  it('writes timezone when supplied', async () => {
    captured.insertRow = null;
    captured.setClause = null;
    await upsertProfile({ id: 'user-1', timezone: 'America/Los_Angeles' });
    expect(captured.insertRow!.timezone).toBe('America/Los_Angeles');
    expect(captured.setClause!.timezone).toBe('America/Los_Angeles');
  });
});
