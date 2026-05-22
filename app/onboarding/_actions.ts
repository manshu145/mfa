'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';

import { createOrganization, hasAnyMembership } from '@/src/db/queries/orgs';
import { upsertProfile } from '@/src/db/queries/profiles';
import { requireSessionUser } from '@/src/lib/auth/session';
import { defaultLimiter } from '@/src/lib/security/ratelimit';
import { sanitizeText } from '@/src/lib/security/sanitize';

export interface OnboardingState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

const nameSchema = z.string().min(2, 'Workspace name must be at least 2 characters.').max(80);
const tzSchema = z.string().max(80).optional();

export async function createWorkspaceAction(
  _prev: OnboardingState | undefined,
  formData: FormData,
): Promise<OnboardingState> {
  const user = await requireSessionUser();

  const limit = await defaultLimiter.limit(`onboard:${user.id}`);
  if (!limit.success) {
    return { error: 'Too many requests. Slow down a moment.' };
  }

  const nameRaw = formData.get('name');
  const tzRaw = formData.get('timezone');
  const fullNameRaw = formData.get('fullName');

  const nameResult = nameSchema.safeParse(typeof nameRaw === 'string' ? nameRaw : '');
  const tzResult = tzSchema.safeParse(
    typeof tzRaw === 'string' && tzRaw.length > 0 ? tzRaw : undefined,
  );

  const fieldErrors: Record<string, string> = {};
  if (!nameResult.success) {
    fieldErrors.name = nameResult.error.issues[0]?.message ?? 'Invalid name.';
  }
  if (!tzResult.success) {
    fieldErrors.timezone = 'Invalid timezone.';
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Please fix the errors below.', fieldErrors };
  }
  if (!nameResult.success) return { error: 'Invalid input.' };

  // Defense: if the user already has a membership somehow (e.g. they
  // accepted an invite in another tab), do not stack a second org. Send
  // them to /dashboard.
  try {
    if (await hasAnyMembership(user.id)) {
      redirect('/dashboard');
    }
  } catch {
    // continue, will surface via the transaction below
  }

  try {
    await upsertProfile({
      id: user.id,
      fullName:
        typeof fullNameRaw === 'string' && fullNameRaw.length > 0
          ? sanitizeText(fullNameRaw).slice(0, 80)
          : null,
      timezone: tzResult.data,
    });
    await createOrganization({
      name: sanitizeText(nameResult.data).slice(0, 80),
      ownerId: user.id,
    });
  } catch {
    return {
      error: 'Could not create the workspace. Check that DATABASE_URL is configured.',
    };
  }

  redirect('/dashboard');
}
