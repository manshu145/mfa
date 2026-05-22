import { describe, expect, it } from 'vitest';

import { hasRole, outranks, rankOf, type Role } from '@/src/lib/auth/permissions';

describe('hasRole', () => {
  const roles: Role[] = ['viewer', 'member', 'admin', 'owner'];

  it('ranks roles in the expected order', () => {
    expect(rankOf('viewer')).toBeLessThan(rankOf('member'));
    expect(rankOf('member')).toBeLessThan(rankOf('admin'));
    expect(rankOf('admin')).toBeLessThan(rankOf('owner'));
  });

  it('grants when actual role >= required role', () => {
    expect(hasRole('viewer', 'viewer')).toBe(true);
    expect(hasRole('viewer', 'member')).toBe(true);
    expect(hasRole('viewer', 'admin')).toBe(true);
    expect(hasRole('viewer', 'owner')).toBe(true);

    expect(hasRole('member', 'member')).toBe(true);
    expect(hasRole('member', 'admin')).toBe(true);
    expect(hasRole('member', 'owner')).toBe(true);

    expect(hasRole('admin', 'admin')).toBe(true);
    expect(hasRole('admin', 'owner')).toBe(true);

    expect(hasRole('owner', 'owner')).toBe(true);
  });

  it('denies when actual role < required role', () => {
    expect(hasRole('member', 'viewer')).toBe(false);
    expect(hasRole('admin', 'viewer')).toBe(false);
    expect(hasRole('admin', 'member')).toBe(false);
    expect(hasRole('owner', 'viewer')).toBe(false);
    expect(hasRole('owner', 'member')).toBe(false);
    expect(hasRole('owner', 'admin')).toBe(false);
  });

  it('is consistent for every role pair', () => {
    for (const required of roles) {
      for (const actual of roles) {
        expect(hasRole(required, actual)).toBe(rankOf(actual) >= rankOf(required));
      }
    }
  });
});

describe('outranks', () => {
  it('only returns true when actor STRICTLY outranks target', () => {
    expect(outranks('owner', 'admin')).toBe(true);
    expect(outranks('owner', 'member')).toBe(true);
    expect(outranks('owner', 'viewer')).toBe(true);
    expect(outranks('admin', 'member')).toBe(true);
    expect(outranks('admin', 'viewer')).toBe(true);
    expect(outranks('member', 'viewer')).toBe(true);
  });

  it('refuses equal-rank moves', () => {
    expect(outranks('owner', 'owner')).toBe(false);
    expect(outranks('admin', 'admin')).toBe(false);
    expect(outranks('member', 'member')).toBe(false);
    expect(outranks('viewer', 'viewer')).toBe(false);
  });

  it('refuses promote-from-below', () => {
    expect(outranks('admin', 'owner')).toBe(false);
    expect(outranks('member', 'admin')).toBe(false);
    expect(outranks('viewer', 'member')).toBe(false);
  });
});
