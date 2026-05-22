import 'server-only';

import { and, eq, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { organizationMembers, organizations } from '@/src/db/schema';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * Creates an organisation owned by `ownerId` and inserts the matching
 * `organization_members` owner row in a single transaction. Returns the
 * organisation row.
 *
 * If the slug derived from `name` is already taken, we append a 6-char
 * random suffix and retry once. Beyond that we surface the error.
 */
export async function createOrganization(input: { name: string; ownerId: string }) {
  const db = getDb();
  const baseSlug = slugify(input.name) || 'workspace';

  return db.transaction(async (tx) => {
    let slug = baseSlug;
    let attempt = 0;
    let orgId: string | null = null;
    while (orgId === null && attempt < 3) {
      try {
        const [row] = await tx
          .insert(organizations)
          .values({ name: input.name, slug, ownerId: input.ownerId })
          .returning();
        orgId = row.id;
      } catch {
        attempt += 1;
        slug = `${baseSlug}-${Math.random().toString(36).slice(2, 8)}`;
      }
    }
    if (!orgId) throw new Error('Could not generate a unique workspace slug.');

    await tx
      .insert(organizationMembers)
      .values({ orgId, userId: input.ownerId, role: 'owner' })
      .onConflictDoNothing({
        target: [organizationMembers.orgId, organizationMembers.userId],
      });

    const [created] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return created;
  });
}

export async function getOrganization(orgId: string) {
  const db = getDb();
  const [row] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  return row;
}

/**
 * Whether the given user has any organisation membership at all. Used by the
 * (app) layout to decide if we should redirect to /onboarding.
 */
export async function hasAnyMembership(userId: string): Promise<boolean> {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, userId));
  return Number(count ?? 0) > 0;
}

export async function removeMember(orgId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .delete(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .returning();
  return row;
}

export async function changeMemberRole(
  orgId: string,
  userId: string,
  role: 'owner' | 'admin' | 'member' | 'viewer',
) {
  const db = getDb();
  const [row] = await db
    .update(organizationMembers)
    .set({ role })
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .returning();
  return row;
}

export async function getMemberRole(
  orgId: string,
  userId: string,
): Promise<'owner' | 'admin' | 'member' | 'viewer' | null> {
  const db = getDb();
  const [row] = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1);
  return (row?.role as 'owner' | 'admin' | 'member' | 'viewer' | undefined) ?? null;
}

export async function deleteOrganization(orgId: string) {
  const db = getDb();
  const [row] = await db.delete(organizations).where(eq(organizations.id, orgId)).returning();
  return row;
}
