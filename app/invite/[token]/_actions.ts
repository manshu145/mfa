'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { acceptInvite } from '@/src/db/queries/invites';
import { upsertProfile } from '@/src/db/queries/profiles';
import { defaultLimiter } from '@/src/lib/security/ratelimit';
import { requireSessionUser } from '@/src/lib/auth/session';

export interface AcceptInviteState {
  ok?: true;
  error?: string;
}

const tokenSchema = z.string().regex(/^[a-f0-9]{32,128}$/i, 'Invalid invite token.');

/**
 * Accepts an invite. Idempotent on the (token, userId) pair: a second
 * submission becomes a no-op rather than an error so refreshing the page
 * after acceptance still routes the user to /dashboard.
 */
export async function acceptInviteAction(
  _prev: AcceptInviteState | undefined,
  formData: FormData,
): Promise<AcceptInviteState> {
  const tokenRaw = formData.get('token');
  const tokenResult = tokenSchema.safeParse(typeof tokenRaw === 'string' ? tokenRaw : '');
  if (!tokenResult.success) return { error: 'Invalid invite link.' };

  const user = await requireSessionUser();

  const limit = await defaultLimiter.limit(`accept-invite:${user.id}`);
  if (!limit.success) return { error: 'Too many attempts. Wait a moment and retry.' };

  // Make sure the user's profile row exists before we insert the membership
  // FK references it. Idempotent.
  try {
    await upsertProfile({
      id: user.id,
      fullName:
        (user.user_metadata?.full_name as string | undefined) ??
        (user.user_metadata?.name as string | undefined) ??
        null,
    });
  } catch {
    // Non-fatal; acceptInvite will fail loudly if the profile is truly missing.
  }

  let result: Awaited<ReturnType<typeof acceptInvite>>;
  try {
    result = await acceptInvite(tokenResult.data, user.id, user.email ?? '');
  } catch {
    return { error: 'Could not accept the invite.' };
  }

  switch (result.status) {
    case 'not_found':
      return { error: 'That invite link is not valid.' };
    case 'expired':
      return { error: 'That invite has expired. Ask for a fresh link.' };
    case 'revoked':
      return { error: 'That invite was revoked.' };
    case 'already_accepted':
      return {
        error: 'That invite has already been used. Ask for a fresh link.',
      };
    case 'email_mismatch':
      return {
        error:
          'This invite was sent to a different email. Sign in with the invited address and try again.',
      };
    case 'accepted':
    case 'already_member':
      revalidatePath('/dashboard');
      revalidatePath('/team');
      redirect('/dashboard');
  }
}
