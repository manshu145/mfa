import { redirect } from 'next/navigation';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AcceptInviteForm } from '@/components/invite/accept-invite-form';
import { getInviteByToken } from '@/src/db/queries/invites';
import { getOrganization } from '@/src/db/queries/orgs';
import { getSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ token: string }>;
}

/**
 * /invite/[token]
 *
 * Public-facing accept page. Verifies token and surfaces a clear status
 * (expired, revoked, not found). If the user is not authenticated, we
 * redirect them to /login with a `next=/invite/<token>` parameter so they
 * land back here after auth and can submit the accept form.
 */
export default async function InvitePage({ params }: PageProps) {
  const { token } = await params;

  const user = await getSessionUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  }

  let invite: Awaited<ReturnType<typeof getInviteByToken>> | undefined;
  let org: Awaited<ReturnType<typeof getOrganization>> | undefined;
  let lookupError: string | null = null;
  try {
    invite = await getInviteByToken(token);
    if (invite) org = await getOrganization(invite.orgId);
  } catch (err) {
    lookupError = err instanceof Error ? err.message : 'Database not configured.';
  }

  if (lookupError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-10">
        <Card>
          <CardHeader>
            <CardTitle>Invite unavailable</CardTitle>
            <CardDescription>{lookupError}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (!invite) {
    return (
      <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-10">
        <Card>
          <CardHeader>
            <CardTitle>Invite not found</CardTitle>
            <CardDescription>
              This link is invalid. Ask the person who invited you to send a fresh link.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const isExpired = invite.expiresAt.getTime() <= Date.now();
  const isRevoked = invite.status === 'revoked';
  const alreadyAccepted = invite.status === 'accepted';

  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-10">
      <Card>
        <CardHeader>
          <CardTitle>Join {org?.name ?? 'this workspace'}</CardTitle>
          <CardDescription>
            You have been invited as <strong>{invite.role}</strong>.
            {invite.email ? ` The invite was addressed to ${invite.email}.` : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {isRevoked ? (
            <p className="text-sm text-destructive">This invite was revoked.</p>
          ) : isExpired && !alreadyAccepted ? (
            <p className="text-sm text-destructive">
              This invite has expired. Ask for a fresh link.
            </p>
          ) : alreadyAccepted ? (
            <p className="text-sm">
              You already accepted this invite. <a href="/dashboard">Go to dashboard.</a>
            </p>
          ) : (
            <AcceptInviteForm token={token} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
