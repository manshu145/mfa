import { Users } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { InviteForm } from '@/components/team/invite-form';
import { listInvites } from '@/src/db/queries/invites';
import { listOrgMembers } from '@/src/db/queries/profiles';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

function relative(value: Date | string | null | undefined): string {
  if (!value) return 'just now';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'recently';
  return formatDistanceToNow(d, { addSuffix: true });
}

export default async function TeamPage() {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }
  if (!orgId) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>No active organization</CardTitle>
            <CardDescription>
              Once you create or join an organisation, your team will appear here.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  // viewers can read the team page; only admins+ can issue invites. The
  // form itself enforces this via assertCanAction inside the action.
  let canInvite = false;
  let role: 'owner' | 'admin' | 'member' | 'viewer' = 'viewer';
  try {
    const r = await assertCanAccessOrg(user.id, orgId, 'viewer');
    role = r.role;
    canInvite = role === 'owner' || role === 'admin';
  } catch (err) {
    if (err instanceof PermissionError) {
      return (
        <div className="mx-auto max-w-3xl">
          <Card>
            <CardHeader>
              <CardTitle>Not allowed</CardTitle>
              <CardDescription>{err.message}</CardDescription>
            </CardHeader>
          </Card>
        </div>
      );
    }
  }

  let members: Awaited<ReturnType<typeof listOrgMembers>> = [];
  let invites: Awaited<ReturnType<typeof listInvites>> = [];
  let lookupError: string | null = null;
  try {
    members = await listOrgMembers(orgId);
    invites = await listInvites(orgId);
  } catch (err) {
    lookupError = err instanceof Error ? err.message : 'Failed to load team.';
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
          <Users className="h-7 w-7 text-primary" aria-hidden="true" />
          Team
        </h1>
        <p className="text-muted-foreground">
          Manage members and roles. Owners can transfer ownership; admins can invite and remove
          members.
        </p>
      </header>

      <section className="grid gap-6 md:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          {lookupError ? (
            <Card>
              <CardHeader>
                <CardTitle>Could not load team</CardTitle>
                <CardDescription>{lookupError}</CardDescription>
              </CardHeader>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Members ({members.length})</CardTitle>
                  <CardDescription>Active members of this workspace.</CardDescription>
                </CardHeader>
                <ul className="divide-y border-t">
                  {members.length === 0 ? (
                    <li className="px-6 py-4 text-sm text-muted-foreground">No members yet.</li>
                  ) : (
                    members.map((m) => (
                      <li
                        key={m.userId}
                        className="flex items-center justify-between gap-3 px-6 py-3"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {m.fullName ?? m.userId.slice(0, 8)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            Joined {relative(m.joinedAt)}
                          </div>
                        </div>
                        <Badge variant="secondary" className="capitalize">
                          {m.role}
                        </Badge>
                      </li>
                    ))
                  )}
                </ul>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Pending invites ({invites.filter((i) => i.status === 'pending').length})</CardTitle>
                  <CardDescription>Links expire after 7 days.</CardDescription>
                </CardHeader>
                <ul className="divide-y border-t">
                  {invites.length === 0 ? (
                    <li className="px-6 py-4 text-sm text-muted-foreground">No invites yet.</li>
                  ) : (
                    invites.map((i) => (
                      <li
                        key={i.id}
                        className="flex items-center justify-between gap-3 px-6 py-3"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">{i.email}</div>
                          <div className="text-xs text-muted-foreground">
                            {i.status === 'pending'
                              ? `Invited ${relative(i.createdAt)} · expires ${relative(i.expiresAt)}`
                              : i.status === 'accepted'
                                ? `Accepted ${relative(i.acceptedAt)}`
                                : 'Revoked'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              i.status === 'pending'
                                ? 'outline'
                                : i.status === 'accepted'
                                  ? 'default'
                                  : 'destructive'
                            }
                            className="capitalize"
                          >
                            {i.status}
                          </Badge>
                          <Badge variant="secondary" className="capitalize">
                            {i.role}
                          </Badge>
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </Card>
            </>
          )}
        </div>

        <aside>
          <h2 className="mb-3 text-lg font-semibold">Invite a teammate</h2>
          {canInvite ? (
            <InviteForm />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>View only</CardTitle>
                <CardDescription>
                  Only owners and admins can invite teammates. Ask one of them to add you.
                </CardDescription>
              </CardHeader>
            </Card>
          )}
        </aside>
      </section>
    </div>
  );
}
