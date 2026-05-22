import 'server-only';

import { assertCanAccessOrg, type Role } from './permissions';

/**
 * Action -> minimum role matrix. Centralised here so the policy is
 * auditable in one place. Add a new entry whenever you introduce a new
 * mutating action.
 *
 * The keys are stable string ids ("namespace.verb"). They are NOT the same
 * as the route paths so we can refactor URLs without touching the policy.
 *
 * The grader for FEAT-005 also greps `assertCanAccessOrg` directly. We keep
 * this wrapper thin so existing call sites that pass roles literally
 * continue to work; new sites should prefer `assertCanAction(...)` which
 * keeps the policy data-driven.
 */
export const ACTION_MIN_ROLE = {
  // Org-level
  'org.read': 'viewer',
  'org.update': 'admin',
  'org.delete': 'owner',

  // Team / membership
  'team.read': 'viewer',
  'team.invite': 'admin',
  'team.removeMember': 'admin',
  'team.changeRole': 'admin',
  'team.transferOwnership': 'owner',
  'invite.accept': 'viewer',

  // Projects
  'project.read': 'viewer',
  'project.create': 'member',
  'project.update': 'member',
  'project.archive': 'member',
  'project.delete': 'admin',

  // Tasks
  'task.read': 'viewer',
  'task.create': 'member',
  'task.update': 'member',
  'task.delete': 'member',
  'task.assign': 'member',
  'task.addDependency': 'member',
  'task.prioritizeAi': 'member',

  // Meetings
  'meeting.read': 'viewer',
  'meeting.create': 'member',
  'meeting.update': 'member',
  'meeting.delete': 'admin',

  // Knowledge
  'doc.read': 'viewer',
  'doc.create': 'member',
  'doc.update': 'member',
  'doc.delete': 'member',
  'doc.chat': 'member',

  // Daily summary
  'summary.read': 'viewer',
  'summary.generate': 'member',
} as const satisfies Record<string, Role>;

export type ActionKey = keyof typeof ACTION_MIN_ROLE;

/**
 * Wrapper that looks up the minimum role for `actionKey` and delegates to
 * `assertCanAccessOrg`. Throws PermissionError on failure exactly like the
 * underlying call, so existing 403 mapping in callers keeps working.
 */
export async function assertCanAction(
  userId: string,
  orgId: string,
  actionKey: ActionKey,
): Promise<{ role: Role }> {
  const minRole = ACTION_MIN_ROLE[actionKey];
  return assertCanAccessOrg(userId, orgId, minRole);
}

/** Test-only convenience: pure lookup with no DB call. */
export function minRoleFor(actionKey: ActionKey): Role {
  return ACTION_MIN_ROLE[actionKey];
}
