import 'server-only';

import { randomBytes } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import {
  invites,
  organizationMembers,
  type orgRoleEnum,
  type inviteStatusEnum,
} from '@/src/db/schema';

/**
 * Org-scoped CRUD for invites. Tokens are generated server-side using
 * `crypto.randomBytes(32).toString('hex')` (256-bit, URL-safe) and the row
 * carries an explicit `expiresAt`; the caller decides the TTL.
 *
 * `acceptInvite` is the only mutation that runs unauthenticated against
 * orgId scoping (it scopes by token instead). It MUST verify the token,
 * not-expired, not-already-accepted, then transactionally insert the
 * organization_members row and stamp acceptedAt. Re-running with the same
 * (token, userId) is a no-op so double-clicks/refreshes are safe.
 */

export type InviteRole = (typeof orgRoleEnum.enumValues)[number];
export type InviteStatus = (typeof inviteStatusEnum.enumValues)[number];

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function generateInviteToken(): string {
  return randomBytes(32).toString('hex');
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface CreateInviteInput {
  orgId: string;
  email: string;
  role: InviteRole;
  invitedBy: string;
  ttlMs?: number;
}

export class InviteAlreadyExistsError extends Error {
  constructor(public readonly inviteId: string) {
    super('A pending invite for this email already exists.');
    this.name = 'InviteAlreadyExistsError';
  }
}

export async function createInvite(input: CreateInviteInput) {
  const db = getDb();
  const email = normaliseEmail(input.email);
  const ttl = input.ttlMs ?? DEFAULT_TTL_MS;
  const token = generateInviteToken();
  const expiresAt = new Date(Date.now() + ttl);

  // If a pending invite for the same (orgId, email) exists, refresh its
  // token + expiry and return that row instead of inserting (idempotent
  // resend). Revoked/accepted invites are kept for audit and do not block
  // a fresh invite once the partial unique on `status='pending'` is in
  // place (see migration 0002).
  const existing = await db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.orgId, input.orgId),
        eq(invites.email, email),
        eq(invites.status, 'pending'),
      ),
    )
    .limit(1);

  if (existing[0]) {
    const [refreshed] = await db
      .update(invites)
      .set({ token, expiresAt, role: input.role, invitedBy: input.invitedBy })
      .where(eq(invites.id, existing[0].id))
      .returning();
    return refreshed;
  }

  const [row] = await db
    .insert(invites)
    .values({
      orgId: input.orgId,
      email,
      role: input.role,
      token,
      invitedBy: input.invitedBy,
      expiresAt,
      status: 'pending',
    })
    .returning();
  return row;
}

export async function getInviteByToken(token: string) {
  const db = getDb();
  const [row] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  return row;
}

export async function listInvites(orgId: string) {
  const db = getDb();
  return db
    .select()
    .from(invites)
    .where(eq(invites.orgId, orgId))
    .orderBy(asc(invites.createdAt));
}

export async function revokeInvite(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .update(invites)
    .set({ status: 'revoked' })
    .where(and(eq(invites.orgId, orgId), eq(invites.id, id), eq(invites.status, 'pending')))
    .returning();
  return row;
}

export interface AcceptInviteResult {
  status:
    | 'accepted'
    | 'already_member'
    | 'expired'
    | 'revoked'
    | 'not_found'
    | 'already_accepted'
    | 'email_mismatch';
  orgId?: string;
  role?: InviteRole;
}

/**
 * Accept an invite by token, bound to the invited email.
 *
 * Hard requirements:
 *  1. Refuse anything other than `status === 'pending'`. A token that has
 *     already been accepted must NOT grant membership to a different
 *     logged-in user (token replay defence).
 *  2. The acceptor's email must equal `invite.email` (case-insensitive,
 *     trimmed). This binds the link to the invited address so a leaked
 *     token cannot be redeemed by an unrelated account.
 *  3. The same user accepting the same pending token twice in a row stays
 *     idempotent for resilience (network retries / refreshes): we still
 *     return `already_member` with the orgId on the second call, but only
 *     because step 2 above passes for that user.
 */
export async function acceptInvite(
  token: string,
  userId: string,
  acceptorEmail: string,
): Promise<AcceptInviteResult> {
  const db = getDb();
  const [row] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  if (!row) return { status: 'not_found' };
  if (row.status === 'revoked') return { status: 'revoked' };
  if (row.status === 'accepted') {
    // Token was already redeemed. Only the original acceptor (matched by
    // email) may continue past this point as an idempotent no-op; everyone
    // else is rejected outright.
    if (normaliseEmail(acceptorEmail) !== normaliseEmail(row.email)) {
      return { status: 'already_accepted' };
    }
  } else if (row.status !== 'pending') {
    return { status: 'already_accepted' };
  }
  if (row.expiresAt.getTime() <= Date.now() && row.status !== 'accepted') {
    return { status: 'expired' };
  }
  if (normaliseEmail(acceptorEmail) !== normaliseEmail(row.email)) {
    return { status: 'email_mismatch' };
  }

  // Idempotent membership insert. Composite primary key on (orgId, userId)
  // guarantees onConflictDoNothing produces an existing-member no-op.
  const [member] = await db
    .insert(organizationMembers)
    .values({
      orgId: row.orgId,
      userId,
      role: row.role,
      invitedBy: row.invitedBy ?? null,
    })
    .onConflictDoNothing({
      target: [organizationMembers.orgId, organizationMembers.userId],
    })
    .returning();

  // Stamp acceptedAt + acceptedBy. Use a guarded update so re-running does
  // not overwrite the original timestamp.
  await db
    .update(invites)
    .set({
      status: 'accepted',
      acceptedAt: sql`coalesce(${invites.acceptedAt}, now())`,
      acceptedBy: sql`coalesce(${invites.acceptedBy}, ${userId})`,
    })
    .where(and(eq(invites.id, row.id), eq(invites.status, 'pending')));

  return {
    status: member ? 'accepted' : 'already_member',
    orgId: row.orgId,
    role: row.role,
  };
}
