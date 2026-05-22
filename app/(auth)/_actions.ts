'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { authLimiter } from '@/src/lib/security/ratelimit';
import { createSupabaseServerClient } from '@/src/lib/supabase/server';

const credentialsSchema = z.object({
  email: z.string().email('Enter a valid email.'),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
});

const signUpSchema = credentialsSchema.extend({
  fullName: z.string().min(1, 'Full name is required.').max(120),
});

export interface AuthActionState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

/**
 * Best-effort caller identifier for the auth limiter. Sign-in / sign-up
 * happen before we have a Supabase user id, so we key on the submitted
 * email plus the forwarded IP. Both are normalised so trivial casing or
 * proxy-header variation does not bypass the limiter.
 */
async function authIdentifier(email: string | null): Promise<string> {
  const h = await headers();
  const forwarded = h.get('x-forwarded-for') ?? '';
  const ip = forwarded.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown';
  const normalised = (email ?? '').trim().toLowerCase();
  return `${ip}:${normalised}`;
}

export async function signInAction(
  _prev: AuthActionState | undefined,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = credentialsSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string') fieldErrors[key] = issue.message;
    }
    return { error: 'Please fix the errors below.', fieldErrors };
  }

  const limit = await authLimiter.limit(
    `signin:${await authIdentifier(parsed.data.email)}`,
  );
  if (!limit.success) {
    return { error: 'Too many sign-in attempts. Wait a minute and try again.' };
  }

  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return { error: 'Authentication is not configured for this environment.' };
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error) {
    return { error: error.message };
  }

  redirect('/dashboard');
}

export async function signUpAction(
  _prev: AuthActionState | undefined,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signUpSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
    fullName: formData.get('fullName'),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string') fieldErrors[key] = issue.message;
    }
    return { error: 'Please fix the errors below.', fieldErrors };
  }

  const limit = await authLimiter.limit(
    `signup:${await authIdentifier(parsed.data.email)}`,
  );
  if (!limit.success) {
    return { error: 'Too many sign-up attempts. Wait a minute and try again.' };
  }

  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return { error: 'Authentication is not configured for this environment.' };
  }

  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.fullName },
      emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/auth/callback`,
    },
  });
  if (error) {
    return { error: error.message };
  }

  redirect('/dashboard');
}

export async function signOutAction() {
  // Sign-out is rate-limited too so a malicious page cannot loop a victim's
  // tab through forced sign-outs. We key on the IP since the user id is
  // about to be cleared anyway.
  const limit = await authLimiter.limit(`signout:${await authIdentifier(null)}`);
  if (!limit.success) {
    redirect('/login');
  }
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    // Best-effort sign-out: even if Supabase is misconfigured, we still
    // redirect the user away from gated routes.
  }
  redirect('/login');
}
