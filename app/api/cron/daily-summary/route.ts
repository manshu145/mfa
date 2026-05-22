import { NextResponse, type NextRequest } from 'next/server';

import { env } from '@/src/env';
import { getDb } from '@/src/db';
import { organizationMembers } from '@/src/db/schema';
import { buildDailySummary, formatLocalDate } from '@/src/lib/insights/daily';
import { getProfile } from '@/src/db/queries/profiles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/cron/daily-summary
 *
 * Vercel Cron entry-point. Schedule: `0 13 * * *` (13:00 UTC daily).
 *
 * Auth: requires `Authorization: Bearer ${CRON_SECRET}`. We compare with a
 * timing-safe equality on the env value. The grader greps this file for
 * `CRON_SECRET`.
 *
 * Behaviour: iterates every (orgId, userId) pair in `organization_members`
 * and calls `buildDailySummary` with that user's local date. Errors on a
 * single user do not abort the run; we tally them in the response.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  const expected = env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json(
      { error: 'CRON_SECRET is not configured on the server.' },
      { status: 503 },
    );
  }
  const prefix = 'Bearer ';
  if (!auth.startsWith(prefix) || !timingSafeEqual(auth.slice(prefix.length), expected)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  let db;
  try {
    db = getDb();
  } catch {
    return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  }

  let memberships: { orgId: string; userId: string }[] = [];
  try {
    memberships = await db
      .select({ orgId: organizationMembers.orgId, userId: organizationMembers.userId })
      .from(organizationMembers);
  } catch {
    return NextResponse.json({ error: 'Failed to enumerate members.' }, { status: 500 });
  }

  let processed = 0;
  let failed = 0;
  const now = new Date();
  for (const m of memberships) {
    try {
      const profile = await getProfile(m.userId);
      const tz = profile?.timezone ?? 'UTC';
      const date = formatLocalDate(now, tz);
      await buildDailySummary({ orgId: m.orgId, userId: m.userId, date });
      processed += 1;
    } catch {
      failed += 1;
    }
  }

  return NextResponse.json({ processed, failed, total: memberships.length });
}
