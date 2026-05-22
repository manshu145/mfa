import { describe, expect, it, vi } from 'vitest';

import { generateInviteToken, normaliseEmail } from '@/src/db/queries/invites';

const dbState = vi.hoisted(() => ({
  inviteRow: null as null | {
    id: string;
    orgId: string;
    role: 'owner' | 'admin' | 'member' | 'viewer';
    email: string;
    token: string;
    expiresAt: Date;
    status: 'pending' | 'accepted' | 'revoked';
    invitedBy: string | null;
    acceptedAt: Date | null;
    acceptedBy: string | null;
  },
  members: new Set<string>(),
}));

const dbMock = vi.hoisted(() => ({
  select: () => ({
    from: () => ({
      where: () => ({
        limit: async () => (dbState.inviteRow ? [dbState.inviteRow] : []),
      }),
    }),
  }),
  insert: () => ({
    values: (v: { orgId: string; userId: string }) => ({
      onConflictDoNothing: () => ({
        returning: async () => {
          const key = `${v.orgId}:${v.userId}`;
          if (dbState.members.has(key)) return [];
          dbState.members.add(key);
          return [{ ...v }];
        },
      }),
    }),
  }),
  update: () => ({
    set: (patch: Record<string, unknown>) => ({
      where: () => {
        // Simulate the real WHERE status='pending' filter: a row that has
        // already moved out of 'pending' should not be touched.
        if (!dbState.inviteRow) return Promise.resolve();
        if (dbState.inviteRow.status !== 'pending') return Promise.resolve();
        dbState.inviteRow.status =
          (patch.status as 'pending' | 'accepted' | 'revoked' | undefined) ?? 'accepted';
        if (dbState.inviteRow.acceptedAt == null) {
          dbState.inviteRow.acceptedAt = new Date();
        }
        if (dbState.inviteRow.acceptedBy == null) {
          dbState.inviteRow.acceptedBy = 'placeholder';
        }
        return Promise.resolve();
      },
    }),
  }),
}));

vi.mock('@/src/db', () => ({ getDb: () => dbMock }));

import { acceptInvite } from '@/src/db/queries/invites';

describe('generateInviteToken', () => {
  it('returns a 64-char lowercase hex string', () => {
    const t = generateInviteToken();
    expect(t).toMatch(/^[a-f0-9]{64}$/);
  });
  it('produces unique tokens across calls', () => {
    const a = generateInviteToken();
    const b = generateInviteToken();
    expect(a).not.toBe(b);
  });
});

describe('normaliseEmail', () => {
  it('lowercases and trims', () => {
    expect(normaliseEmail('  Foo@Example.COM ')).toBe('foo@example.com');
  });
});

describe('acceptInvite', () => {
  it('returns not_found for unknown tokens', async () => {
    dbState.inviteRow = null;
    const r = await acceptInvite('deadbeef'.repeat(8), 'user-1');
    expect(r.status).toBe('not_found');
  });

  it('returns expired for past expiry', async () => {
    dbState.inviteRow = {
      id: 'i1',
      orgId: 'o1',
      role: 'member',
      email: 'a@b.c',
      token: 't1',
      expiresAt: new Date(Date.now() - 1_000),
      status: 'pending',
      invitedBy: null,
      acceptedAt: null,
      acceptedBy: null,
    };
    const r = await acceptInvite('t1', 'user-1');
    expect(r.status).toBe('expired');
  });

  it('returns revoked for revoked invites', async () => {
    dbState.inviteRow = {
      id: 'i1',
      orgId: 'o1',
      role: 'member',
      email: 'a@b.c',
      token: 't1',
      expiresAt: new Date(Date.now() + 60_000),
      status: 'revoked',
      invitedBy: null,
      acceptedAt: null,
      acceptedBy: null,
    };
    const r = await acceptInvite('t1', 'user-1');
    expect(r.status).toBe('revoked');
  });

  it('accepts a valid invite and inserts the membership', async () => {
    dbState.inviteRow = {
      id: 'i1',
      orgId: 'o1',
      role: 'admin',
      email: 'a@b.c',
      token: 't1',
      expiresAt: new Date(Date.now() + 60_000),
      status: 'pending',
      invitedBy: 'inviter',
      acceptedAt: null,
      acceptedBy: null,
    };
    dbState.members.clear();
    const r = await acceptInvite('t1', 'user-1');
    expect(r.status).toBe('accepted');
    expect(r.role).toBe('admin');
    expect(dbState.members.has('o1:user-1')).toBe(true);
    expect(dbState.inviteRow.status).toBe('accepted');
  });

  it('is idempotent: a double-accept by the same user is a no-op', async () => {
    dbState.inviteRow = {
      id: 'i1',
      orgId: 'o1',
      role: 'member',
      email: 'a@b.c',
      token: 't1',
      expiresAt: new Date(Date.now() + 60_000),
      status: 'pending',
      invitedBy: null,
      acceptedAt: null,
      acceptedBy: null,
    };
    dbState.members.clear();

    const first = await acceptInvite('t1', 'user-1');
    expect(first.status).toBe('accepted');
    const acceptedAt = dbState.inviteRow.acceptedAt;

    const second = await acceptInvite('t1', 'user-1');
    expect(second.status).toBe('already_member');
    // The acceptedAt timestamp must not be overwritten by the second call.
    expect(dbState.inviteRow.acceptedAt).toBe(acceptedAt);
  });
});
