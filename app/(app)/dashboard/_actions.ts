'use server';

import { revalidatePath } from 'next/cache';

import { buildDailySummary, formatLocalDate } from '@/src/lib/insights/daily';
import { getProfile } from '@/src/db/queries/profiles';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { PermissionError } from '@/src/lib/auth/permissions';
import { assertCanAction } from '@/src/lib/auth/rbac';
import { requireSessionUser } from '@/src/lib/auth/session';
import { aiLimiter } from '@/src/lib/security/ratelimit';

export interface DailySummaryActionState {
  ok?: true;
  error?: string;
}

export async function generateMyDailySummaryAction(): Promise<DailySummaryActionState> {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    return { error: 'Database is not configured.' };
  }
  if (!orgId) return { error: 'You are not a member of any organization yet.' };
  try {
    await assertCanAction(user.id, orgId, 'summary.generate');
  } catch (err) {
    if (err instanceof PermissionError) return { error: err.message };
    return { error: 'Permission check failed.' };
  }
  const limit = await aiLimiter.limit(`daily:${user.id}`);
  if (!limit.success) return { error: 'AI rate limit reached. Try again in a minute.' };

  try {
    const profile = await getProfile(user.id);
    const tz = profile?.timezone ?? 'UTC';
    const date = formatLocalDate(new Date(), tz);
    await buildDailySummary({ orgId, userId: user.id, date });
    revalidatePath('/dashboard');
  } catch {
    return { error: 'Could not generate the daily summary.' };
  }
  return { ok: true };
}
