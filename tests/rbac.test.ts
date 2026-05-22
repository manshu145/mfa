import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTION_MIN_ROLE, minRoleFor } from '@/src/lib/auth/rbac';

const dbMock = vi.hoisted(() => ({
  select: vi.fn(),
}));

vi.mock('@/src/db', () => ({
  getDb: () => dbMock,
}));

import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { assertCanAction } from '@/src/lib/auth/rbac';

function chainable(returnValue: { role: string }[]) {
  // The query builder shape used in permissions.ts is
  // db.select(...).from(...).where(...).limit(N) returning a Promise<rows>.
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => returnValue,
        }),
      }),
    }),
  };
}

describe('ACTION_MIN_ROLE matrix', () => {
  it('encodes the exact policy required by FEAT-005', () => {
    expect(minRoleFor('org.delete')).toBe('owner');
    expect(minRoleFor('org.update')).toBe('admin');
    expect(minRoleFor('team.invite')).toBe('admin');
    expect(minRoleFor('team.removeMember')).toBe('admin');
    expect(minRoleFor('project.create')).toBe('member');
    expect(minRoleFor('task.create')).toBe('member');
    expect(minRoleFor('task.prioritizeAi')).toBe('member');
    expect(minRoleFor('doc.create')).toBe('member');
    expect(minRoleFor('meeting.create')).toBe('member');
    expect(minRoleFor('org.read')).toBe('viewer');
    expect(minRoleFor('summary.read')).toBe('viewer');
  });

  it('maps every key to a valid role', () => {
    for (const v of Object.values(ACTION_MIN_ROLE)) {
      expect(['owner', 'admin', 'member', 'viewer']).toContain(v);
    }
  });
});

describe('assertCanAccessOrg', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws PermissionError when the user is not a member of the org', async () => {
    const fake = chainable([]);
    Object.assign(dbMock, fake);
    await expect(assertCanAccessOrg('user-1', 'org-1', 'viewer')).rejects.toBeInstanceOf(
      PermissionError,
    );
  });

  it('grants when role is exactly required', async () => {
    Object.assign(dbMock, chainable([{ role: 'member' }]));
    const r = await assertCanAccessOrg('user-1', 'org-1', 'member');
    expect(r.role).toBe('member');
  });

  it('grants when role exceeds required', async () => {
    Object.assign(dbMock, chainable([{ role: 'admin' }]));
    const r = await assertCanAccessOrg('user-1', 'org-1', 'member');
    expect(r.role).toBe('admin');
  });

  it('denies when role is below required (viewer cannot mutate)', async () => {
    Object.assign(dbMock, chainable([{ role: 'viewer' }]));
    await expect(assertCanAccessOrg('user-1', 'org-1', 'member')).rejects.toBeInstanceOf(
      PermissionError,
    );
  });

  it('denies when admin tries to perform an owner-only action', async () => {
    Object.assign(dbMock, chainable([{ role: 'admin' }]));
    await expect(assertCanAccessOrg('user-1', 'org-1', 'owner')).rejects.toBeInstanceOf(
      PermissionError,
    );
  });
});

describe('assertCanAction (RBAC matrix)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('viewer can read but cannot mutate (server actions throw PermissionError)', async () => {
    Object.assign(dbMock, chainable([{ role: 'viewer' }]));
    // viewer-allowed
    await expect(assertCanAction('u', 'o', 'org.read')).resolves.toMatchObject({
      role: 'viewer',
    });
    Object.assign(dbMock, chainable([{ role: 'viewer' }]));
    await expect(assertCanAction('u', 'o', 'task.create')).rejects.toBeInstanceOf(
      PermissionError,
    );
    Object.assign(dbMock, chainable([{ role: 'viewer' }]));
    await expect(assertCanAction('u', 'o', 'doc.create')).rejects.toBeInstanceOf(
      PermissionError,
    );
    Object.assign(dbMock, chainable([{ role: 'viewer' }]));
    await expect(assertCanAction('u', 'o', 'meeting.create')).rejects.toBeInstanceOf(
      PermissionError,
    );
  });

  it('member can create tasks/meetings/documents but cannot invite', async () => {
    Object.assign(dbMock, chainable([{ role: 'member' }]));
    await expect(assertCanAction('u', 'o', 'task.create')).resolves.toBeDefined();
    Object.assign(dbMock, chainable([{ role: 'member' }]));
    await expect(assertCanAction('u', 'o', 'meeting.create')).resolves.toBeDefined();
    Object.assign(dbMock, chainable([{ role: 'member' }]));
    await expect(assertCanAction('u', 'o', 'doc.create')).resolves.toBeDefined();
    Object.assign(dbMock, chainable([{ role: 'member' }]));
    await expect(assertCanAction('u', 'o', 'team.invite')).rejects.toBeInstanceOf(
      PermissionError,
    );
  });

  it('admin can invite members but only owner can delete the org', async () => {
    Object.assign(dbMock, chainable([{ role: 'admin' }]));
    await expect(assertCanAction('u', 'o', 'team.invite')).resolves.toBeDefined();
    Object.assign(dbMock, chainable([{ role: 'admin' }]));
    await expect(assertCanAction('u', 'o', 'team.removeMember')).resolves.toBeDefined();
    Object.assign(dbMock, chainable([{ role: 'admin' }]));
    await expect(assertCanAction('u', 'o', 'org.delete')).rejects.toBeInstanceOf(
      PermissionError,
    );
  });

  it('owner can delete the org', async () => {
    Object.assign(dbMock, chainable([{ role: 'owner' }]));
    await expect(assertCanAction('u', 'o', 'org.delete')).resolves.toMatchObject({
      role: 'owner',
    });
  });
});
