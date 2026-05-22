import 'server-only';

import { redirect } from 'next/navigation';
import type { User } from '@supabase/supabase-js';

import { createSupabaseServerClient } from '@/src/lib/supabase/server';

/**
 * Returns the currently signed-in Supabase user, or null when there is no
 * session (or when env is misconfigured for sandboxed builds).
 */
export async function getSessionUser(): Promise<User | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error) return null;
    return data.user ?? null;
  } catch {
    return null;
  }
}

/**
 * Server-only helper for gated routes. Redirects to /login when there is no
 * authenticated user. The redirect throws, so the function "returns" User.
 */
export async function requireSessionUser(): Promise<User> {
  const user = await getSessionUser();
  if (!user) {
    redirect('/login');
  }
  return user;
}
