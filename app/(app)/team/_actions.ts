'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createInvite, revokeInvite } from '@/src/db/queries/invites';
import {
  changeMemberRole,
  getMemberRole,
  removeMember,
  transferOrgOwnership,
} from '@/src/db/queries/orgs';
import { countOrgMembersByRole } from '@/src/db/queries/profiles';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { outranks, PermissionError, type Role } from '@/src/lib/auth/permissions';
import { assertCanAction, type ActionKey } from '@/src/lib/auth/rbac';
import { requireSessionUser } from '@/src/lib/auth/session';
import { defaultLimiter } from '@/src/lib/security/ratelimit';
import { sanitizeText } from '@/src/lib/security/sanitize';

interface ResolvedActor {
  userId: string;
  orgId: string;
  role: Role;
}

async function resolveActor(
  actionKey: ActionKey,
): Promise<{ ok: true; actor: ResolvedActor } | { ok: false; error: string }> {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    return { ok: false, error: 'Database is not configured.' };
  }
  if (!orgId) return { ok: false, error: 'You are not a member of any organization yet.' };
  let role: Role;
  try {
    const result = await assertCanAction(user.id, orgId, actionKey);
    role = result.role;
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: err.message };
    return { ok: false, error: 'Permission check failed.' };
  }
  return { ok: true, actor: { userId: user.id, orgId, role } };
}

export interface TeamMutationState {
  ok?: true;
  error?: string;
  fieldErrors?: Record<string, string>;
  inviteUrl?: string;
}

const emailSchema = z.string().email().max(255);
const roleSchema = z.enum(['admin', 'member', 'viewer']);
const idSchema = z.string().uuid();

export async function inviteMemberAction(
  _prev: TeamMutationState | undefined,
  formData: FormData,
): Promise<TeamMutationState> {
  const actor = await resolveActor('team.invite');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`invite:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many invites. Slow down a moment.' };

  const emailResult = emailSchema.safeParse(formData.get('email') ?? '');
  const roleResult = roleSchema.safeParse(formData.get('role') ?? 'member');

  const fieldErrors: Record<string, string> = {};
  if (!emailResult.success) fieldErrors.email = 'Enter a valid email.';
  if (!roleResult.success) fieldErrors.role = 'Pick a role.';
  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Please fix the errors below.', fieldErrors };
  }
  if (!emailResult.success || !roleResult.success) return { error: 'Invalid input.' };

  let inviteToken = '';
  try {
    const row = await createInvite({
      orgId: actor.actor.orgId,
      email: sanitizeText(emailResult.data).toLowerCase(),
      role: roleResult.data,
      invitedBy: actor.actor.userId,
    });
    inviteToken = row?.token ?? '';
  } catch {
    return { error: 'Could not create the invite.' };
  }

  const base =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ?? 'http://localhost:3000';
  const inviteUrl = inviteToken ? `${base}/invite/${inviteToken}` : undefined;
  revalidatePath('/team');
  return { ok: true, inviteUrl };
}

export async function revokeInviteAction(inviteId: string): Promise<TeamMutationState> {
  const idParsed = idSchema.safeParse(inviteId);
  if (!idParsed.success) return { error: 'Invalid invite id.' };
  const actor = await resolveActor('team.invite');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`invite-revoke:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };
  try {
    await revokeInvite(actor.actor.orgId, idParsed.data);
    revalidatePath('/team');
  } catch {
    return { error: 'Could not revoke the invite.' };
  }
  return { ok: true };
}

export async function changeMemberRoleAction(
  userId: string,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Promise<TeamMutationState> {
  const idParsed = idSchema.safeParse(userId);
  if (!idParsed.success) return { error: 'Invalid user id.' };
  const actor = await resolveActor('team.changeRole');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`role-change:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  // Acting on yourself is always rejected. Use the dedicated leave path.
  if (idParsed.data === actor.actor.userId) {
    return { error: 'You cannot change your own role.' };
  }

  // Look up the target member's CURRENT role so we can check rank.
  let targetRole: Role | null = null;
  try {
    targetRole = await getMemberRole(actor.actor.orgId, idParsed.data);
  } catch {
    return { error: 'Could not look up the target member.' };
  }
  if (!targetRole) return { error: 'That member is not in this workspace.' };

  // Strict rank rule: actor must outrank the CURRENT target role AND must
  // outrank the NEW role they're trying to assign. Equal rank is forbidden
  // so two admins cannot demote each other.
  if (!outranks(actor.actor.role, targetRole)) {
    return { error: 'You cannot change the role of a member at or above your rank.' };
  }
  if (role === 'owner') {
    // Promotion to owner is the ownership-handoff path: only an existing
    // owner can grant 'owner' to anyone else.
    if (actor.actor.role !== 'owner') {
      return { error: 'Only the workspace owner can hand off ownership.' };
    }
  } else if (!outranks(actor.actor.role, role)) {
    // Actor cannot grant a role at or above their own rank.
    return { error: 'You cannot assign a role at or above your rank.' };
  }

  // Last-owner guard: refuse to demote the last remaining owner so the
  // workspace cannot be left ownerless.
  if (targetRole === 'owner' && role !== 'owner') {
    let owners = 0;
    try {
      owners = await countOrgMembersByRole(actor.actor.orgId, 'owner');
    } catch {
      return { error: 'Could not verify the workspace owner count.' };
    }
    if (owners <= 1) {
      return { error: 'You cannot demote the last owner of the workspace.' };
    }
  }

  try {
    await changeMemberRole(actor.actor.orgId, idParsed.data, role);
    revalidatePath('/team');
  } catch {
    return { error: 'Could not update the role.' };
  }
  return { ok: true };
}

export async function removeMemberAction(userId: string): Promise<TeamMutationState> {
  const idParsed = idSchema.safeParse(userId);
  if (!idParsed.success) return { error: 'Invalid user id.' };
  const actor = await resolveActor('team.removeMember');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`member-remove:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };
  if (idParsed.data === actor.actor.userId) {
    return { error: 'You cannot remove yourself from the workspace.' };
  }

  // Same rank rule as role-change: actor must strictly outrank target.
  let targetRole: Role | null = null;
  try {
    targetRole = await getMemberRole(actor.actor.orgId, idParsed.data);
  } catch {
    return { error: 'Could not look up the target member.' };
  }
  if (!targetRole) return { error: 'That member is not in this workspace.' };
  if (!outranks(actor.actor.role, targetRole)) {
    return { error: 'You cannot remove a member at or above your rank.' };
  }

  // Last-owner guard.
  if (targetRole === 'owner') {
    let owners = 0;
    try {
      owners = await countOrgMembersByRole(actor.actor.orgId, 'owner');
    } catch {
      return { error: 'Could not verify the workspace owner count.' };
    }
    if (owners <= 1) {
      return { error: 'You cannot remove the last owner of the workspace.' };
    }
  }

  try {
    await removeMember(actor.actor.orgId, idParsed.data);
    revalidatePath('/team');
  } catch {
    return { error: 'Could not remove the member.' };
  }
  return { ok: true };
}

/**
 * Transfer workspace ownership from the acting owner to a target member.
 *
 * The strict-rank rule used by `changeMemberRoleAction` rejects equal-rank
 * moves so two owners cannot ping-pong each other out of the org. That
 * leaves a workspace with two or more owners with no UI path to demote
 * either of them. This action closes the gap by handling the
 * peer-on-peer case explicitly: it validates the actor is an owner,
 * validates the target is a member, then atomically promotes the target
 * to owner and demotes the actor to admin in a single transaction. Both
 * happen or neither happens (transactional via `transferOrgOwnership`).
 *
 * The last-owner guard is preserved by virtue of the atomicity: there is
 * always at least one owner before, during, and after the call. v2 #1.
 */
export async function transferOwnershipAction(
  targetUserId: string,
): Promise<TeamMutationState> {
  const idParsed = idSchema.safeParse(targetUserId);
  if (!idParsed.success) return { error: 'Invalid user id.' };
  const actor = await resolveActor('team.transferOwnership');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`transfer-ownership:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  // Acting on yourself is rejected. The whole point of the flow is to
  // hand the seat to someone else.
  if (idParsed.data === actor.actor.userId) {
    return { error: 'You cannot transfer ownership to yourself.' };
  }

  // Only an existing owner can hand off ownership. The RBAC matrix
  // already enforces this via 'team.transferOwnership' = 'owner', but
  // we restate the invariant here so a future change to the matrix
  // does not silently widen the policy.
  if (actor.actor.role !== 'owner') {
    return { error: 'Only the workspace owner can transfer ownership.' };
  }

  // Validate the target is a member of the org BEFORE we open the
  // transaction. Saves a needless round-trip when the id is wrong.
  let targetRole: Role | null = null;
  try {
    targetRole = await getMemberRole(actor.actor.orgId, idParsed.data);
  } catch {
    return { error: 'Could not look up the target member.' };
  }
  if (!targetRole) return { error: 'That member is not in this workspace.' };

  try {
    await transferOrgOwnership(
      actor.actor.orgId,
      actor.actor.userId,
      idParsed.data,
    );
    revalidatePath('/team');
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : 'Could not transfer ownership.',
    };
  }
  return { ok: true };
}
