import { NextResponse, type NextRequest } from 'next/server';

import { createSupabaseServerClient } from '@/src/lib/supabase/server';
import { parseSafeRedirect } from '@/src/lib/security/redirect';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  // Validate the `next` param against an allow-list. An attacker-controlled
  // string like `//evil.com` or `/\\evil.com` would otherwise produce
  // `https://app.example.com//evil.com`, which browsers normalise to
  // `https://evil.com` (open redirect). Anything that does not pass the
  // strict same-origin check falls back to /dashboard.
  const next = parseSafeRedirect(searchParams.get('next'), '/dashboard');

  if (code) {
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.exchangeCodeForSession(code);
    } catch {
      return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
    }
  }

  return NextResponse.redirect(`${origin}${next}`);
}
