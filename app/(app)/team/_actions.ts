'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createInvite, revokeInvite } from '@/src/db/queries/invites';
import { changeMemberRole, removeMember } from '@/src/db/queries/orgs';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { PermissionError } from '@/src/lib/auth/permissions';
import { assertCanAction, type ActionKey } from '@/src/lib/auth/rbac';
import { requireSessionUser } from '@/src/lib/auth/session';
import { defaultLimiter } from '@/src/lib/security/ratelimit';
import { sanitizeText } from '@/src/lib/security/sanitize';

interface ResolvedActor {
  userId: string;
  orgId: string;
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
  try {
    await assertCanAction(user.id, orgId, actionKey);
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: err.message };
    return { ok: false, error: 'Permission check failed.' };
  }
  return { ok: true, actor: { userId: user.id, orgId } };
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
  // Only an existing owner can promote someone to owner.
  if (role === 'owner') {
    const ownerCheck = await resolveActor('org.delete');
    if (!ownerCheck.ok) {
      return { error: 'Only the workspace owner can hand off ownership.' };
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
  try {
    await removeMember(actor.actor.orgId, idParsed.data);
    revalidatePath('/team');
  } catch {
    return { error: 'Could not remove the member.' };
  }
  return { ok: true };
}
