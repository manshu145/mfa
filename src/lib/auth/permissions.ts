import 'server-only';

import { and, eq } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { organizationMembers } from '@/src/db/schema';

export type Role = 'owner' | 'admin' | 'member' | 'viewer';

const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function rankOf(role: Role): number {
  return ROLE_RANK[role];
}

/**
 * Returns true when `actual` is at least as privileged as `required`.
 * Owner > admin > member > viewer.
 */
export function hasRole(required: Role, actual: Role): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

/**
 * Returns true when `actor` strictly outranks `target`. Used by the
 * team-management actions to block an admin from demoting / removing
 * another admin or an owner. Equal-rank moves are forbidden so two
 * admins cannot ping-pong each other out of the org.
 */
export function outranks(actor: Role, target: Role): boolean {
  return ROLE_RANK[actor] > ROLE_RANK[target];
}

export class PermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

/**
 * Enforces that the given Supabase user belongs to the given organisation
 * and holds at least the required role. Throws a typed PermissionError on
 * failure so callers can map it to a 403 response.
 */
export async function assertCanAccessOrg(
  supabaseUserId: string,
  orgId: string,
  requiredRole: Role,
): Promise<{ role: Role }> {
  const db = getDb();
  const rows = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.userId, supabaseUserId), eq(organizationMembers.orgId, orgId)))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new PermissionError('User is not a member of this organization.');
  }
  if (!hasRole(requiredRole, row.role as Role)) {
    throw new PermissionError(
      `User role '${row.role}' does not meet required role '${requiredRole}'.`,
    );
  }
  return { role: row.role as Role };
}
