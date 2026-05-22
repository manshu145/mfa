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
 * Idempotent profile upsert. Only fields the caller explicitly supplied
 * are written on conflict; omitted fields keep their existing value via
 * `coalesce(excluded.*, profiles.*)`. Without this guard, calling
 * `upsertProfile({ id })` from `acceptInviteAction` (which usually has
 * no name in `user_metadata`) would clobber a previously set display
 * name to NULL.
 */
export async function upsertProfile(input: {
  id: string;
  fullName?: string | null;
  avatarUrl?: string | null;
  timezone?: string;
}) {
  const db = getDb();
  // Fields the caller did not provide (`undefined`) are dropped from the
  // INSERT row entirely so onConflictDoUpdate.set sees them as absent and
  // does not write a NULL. We use coalesce(excluded.*, profiles.*) on
  // every nullable column so an unset key falls back to the existing
  // row's value. Note that `coalesce(null, existing)` returns `existing`,
  // so passing an explicit `null` ALSO preserves the existing value
  // (this is the safer default for our callers, who never want to clear
  // a previously-set name accidentally). If we ever need an explicit
  // "clear this column" caller, switch the per-column expression to
  // `excluded.*` for that column instead.
  const insertRow: {
    id: string;
    fullName?: string | null;
    avatarUrl?: string | null;
    timezone?: string;
  } = { id: input.id, timezone: input.timezone ?? 'UTC' };
  if (Object.prototype.hasOwnProperty.call(input, 'fullName')) {
    insertRow.fullName = input.fullName ?? null;
  }
  if (Object.prototype.hasOwnProperty.call(input, 'avatarUrl')) {
    insertRow.avatarUrl = input.avatarUrl ?? null;
  }

  const setOnConflict: Record<string, unknown> = {};
  if (Object.prototype.hasOwnProperty.call(input, 'fullName')) {
    setOnConflict.fullName = sql`coalesce(excluded.full_name, ${profiles.fullName})`;
  }
  if (Object.prototype.hasOwnProperty.call(input, 'avatarUrl')) {
    setOnConflict.avatarUrl = sql`coalesce(excluded.avatar_url, ${profiles.avatarUrl})`;
  }
  if (input.timezone) {
    setOnConflict.timezone = input.timezone;
  }

  // If nothing to update, still insert (or no-op via DO NOTHING-equivalent).
  // Postgres requires the SET clause to be non-empty for DO UPDATE, so when
  // the caller passed only `id` we fall back to a touch of `timezone` to
  // its existing value (cheap no-op).
  if (Object.keys(setOnConflict).length === 0) {
    setOnConflict.timezone = sql`${profiles.timezone}`;
  }

  const [row] = await db
    .insert(profiles)
    .values(insertRow)
    .onConflictDoUpdate({ target: profiles.id, set: setOnConflict })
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
