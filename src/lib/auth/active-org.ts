import 'server-only';

import { asc, eq } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { organizationMembers } from '@/src/db/schema';

/**
 * Resolves the "active" organisation for a Supabase user. Until we add a
 * dedicated org switcher (FEAT-006), the active org is simply the first one
 * the user joined. Returns null when the user has no membership yet.
 *
 * This is a thin convenience: every server action / route handler must still
 * call assertCanAccessOrg(userId, orgId, requiredRole) before any mutation.
 */
export async function getActiveOrgId(userId: string): Promise<string | null> {
  const db = getDb();
  const rows = await db
    .select({ orgId: organizationMembers.orgId })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, userId))
    .orderBy(asc(organizationMembers.joinedAt))
    .limit(1);
  return rows[0]?.orgId ?? null;
}
