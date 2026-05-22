import 'server-only';

import { eq, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { organizationMembers, profiles } from '@/src/db/schema';

export async function getProfile(userId: string) {
  const db = getDb();
  const [row] = await db.select().from(profiles).where(eq(profiles.id, userId)).limit(1);
  return row;
}

/**
 * Idempotent profile upsert. We rely on the unique primary key on `id` so
 * onConflictDoUpdate refreshes the displayable fields without losing the
 * timezone the user might have configured.
 */
export async function upsertProfile(input: {
  id: string;
  fullName?: string | null;
  avatarUrl?: string | null;
  timezone?: string;
}) {
  const db = getDb();
  const [row] = await db
    .insert(profiles)
    .values({
      id: input.id,
      fullName: input.fullName ?? null,
      avatarUrl: input.avatarUrl ?? null,
      timezone: input.timezone ?? 'UTC',
    })
    .onConflictDoUpdate({
      target: profiles.id,
      set: {
        fullName: input.fullName ?? null,
        avatarUrl: input.avatarUrl ?? null,
        ...(input.timezone ? { timezone: input.timezone } : {}),
      },
    })
    .returning();
  return row;
}

export async function listOrgMembers(orgId: string) {
  const db = getDb();
  return db
    .select({
      userId: organizationMembers.userId,
      role: organizationMembers.role,
      joinedAt: organizationMembers.joinedAt,
      fullName: profiles.fullName,
      avatarUrl: profiles.avatarUrl,
      timezone: profiles.timezone,
    })
    .from(organizationMembers)
    .innerJoin(profiles, eq(profiles.id, organizationMembers.userId))
    .where(eq(organizationMembers.orgId, orgId))
    .orderBy(organizationMembers.joinedAt);
}

export async function countOrgMembersByRole(orgId: string, role: 'owner' | 'admin' | 'member' | 'viewer') {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(organizationMembers)
    .where(sql`${organizationMembers.orgId} = ${orgId} and ${organizationMembers.role} = ${role}`);
  return Number(count ?? 0);
}
