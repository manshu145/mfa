import type { NextRequest } from 'next/server';

import { updateSession } from '@/src/lib/supabase/middleware';

/**
 * TODO(security): generate a per-request nonce here and forward it via
 * an `x-nonce` request header so server components can pin
 * `<Script nonce={...}>` and we can drop `'unsafe-inline'` from the
 * `script-src` CSP directive in `next.config.ts`. Implementation
 * sketch: `crypto.randomUUID().replace(/-/g, '')`, set on the
 * NextResponse via `response.headers.set('x-nonce', nonce)`, and
 * compose the CSP here on the response (replacing the static one in
 * next.config.ts for HTML routes). Static asset routes can keep the
 * looser policy.
 */
export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Run on all paths except:
     * - _next/static (static files)
     * - _next/image (image optimisation)
     * - favicon.ico
     * - any file with an extension under public/
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
