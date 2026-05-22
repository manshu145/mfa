import { NextResponse, type NextRequest } from "next/server";

/**
 * Edge middleware skeleton.
 *
 * In the auth step we'll:
 *   - refresh the Supabase session cookie
 *   - redirect unauthenticated users away from (app) and onboarding
 *   - redirect authenticated users away from (auth) pages
 *
 * For now it's a pass-through so the build is clean and the matcher is
 * already configured.
 */
export function middleware(_request: NextRequest) {
  return NextResponse.next();
}

export const config = {
  // Match everything except Next internals, the favicon, and static assets.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\..*).*)",
  ],
};
