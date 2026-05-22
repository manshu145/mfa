import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { PermissionError } from '@/src/lib/auth/permissions';
import { assertCanAction } from '@/src/lib/auth/rbac';
import { aiLimiter } from '@/src/lib/security/ratelimit';
import { createSupabaseServerClient } from '@/src/lib/supabase/server';
import { prioritizeTasksForOrg } from '@/src/lib/insights/prioritize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/tasks/prioritize
 *
 * Body: { scope: 'all' | 'project' | 'mine', projectId?: uuid }.
 *
 * RBAC: requires `task.prioritizeAi` (member+). Viewers are blocked.
 * Rate limit: aiLimiter keyed on userId.
 *
 * The orgId is resolved server-side from the session via getActiveOrgId so
 * clients cannot target another tenant.
 */
const bodySchema = z.object({
  scope: z.enum(['all', 'project', 'mine']).default('all'),
  projectId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return NextResponse.json(
      { error: 'Auth is not configured for this environment.' },
      { status: 503 },
    );
  }
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const limit = await aiLimiter.limit(`prioritize:${user.id}`);
  if (!limit.success) {
    return NextResponse.json(
      { error: 'AI rate limit reached. Try again in a minute.' },
      { status: 429 },
    );
  }

  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    return NextResponse.json({ error: 'Database is not configured.' }, { status: 503 });
  }
  if (!orgId) {
    return NextResponse.json({ error: 'No active organization.' }, { status: 403 });
  }

  try {
    await assertCanAction(user.id, orgId, 'task.prioritizeAi');
  } catch (err) {
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json({ error: 'Permission check failed.' }, { status: 500 });
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (parsed.scope === 'project' && !parsed.projectId) {
    return NextResponse.json(
      { error: 'projectId is required when scope=project.' },
      { status: 400 },
    );
  }

  try {
    const result = await prioritizeTasksForOrg({
      orgId,
      scope: parsed.scope,
      projectId: parsed.projectId,
      userId: parsed.scope === 'mine' ? user.id : undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Prioritisation failed.' },
      { status: 500 },
    );
  }
}
