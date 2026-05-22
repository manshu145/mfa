import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { getMeetingById } from '@/src/db/queries/meetings';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { assertCanAccessOrg, PermissionError } from '@/src/lib/auth/permissions';
import { defaultLimiter } from '@/src/lib/security/ratelimit';
import { createSupabaseServerClient } from '@/src/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * Per-request budget. Vercel Hobby kills handlers at 10s, Pro at 60s.
 * The SSE poll window MUST stay below the lowest tier we deploy to so
 * the connection closes cleanly (with a `done` event) before the
 * platform terminates it. The client is expected to reconnect via
 * EventSource's automatic retry; the meeting detail page already does
 * this. The proper fix is Supabase Realtime; this poll loop is the
 * stop-gap. See DEPLOYMENT.md.
 */
export const maxDuration = 25;

const idSchema = z.string().uuid();

interface Ctx {
  params: Promise<{ id: string }>;
}

const TERMINAL_STATUSES = new Set(['ready', 'failed']);
const POLL_INTERVAL_MS = 2_000;
// Slightly under the route's `maxDuration` so we always emit a `done`
// event before the platform kills the connection.
const MAX_DURATION_MS = 22_000;

/**
 * Server-Sent Events stream that emits a `status` event each time the
 * meeting's status changes, then closes once the meeting reaches a terminal
 * state (`ready` or `failed`). We intentionally use polling rather than
 * Supabase Realtime so the route works in environments where the Realtime
 * websocket is unavailable (e.g. the offline sandbox build). Wiring up a
 * Realtime channel named `meeting:{id}` is a follow-up once the deployment
 * has access to a live Supabase project.
 */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid meeting id.' }, { status: 400 });
  }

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

  const limit = await defaultLimiter.limit(`meeting-stream:${user.id}`);
  if (!limit.success) {
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });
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
    await assertCanAccessOrg(user.id, orgId, 'viewer');
  } catch (err) {
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json({ error: 'Permission check failed.' }, { status: 500 });
  }

  const orgIdResolved = orgId;
  const meetingId = parsedId.data;

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const startedAt = Date.now();
      let lastStatus: string | null = null;

      const send = (event: string, data: unknown) => {
        if (closed) return;
        const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        controller.enqueue(encoder.encode(payload));
      };

      // Greet the client so EventSource opens the connection promptly.
      send('open', { meetingId });

      while (!closed && Date.now() - startedAt < MAX_DURATION_MS) {
        try {
          const meeting = await getMeetingById(orgIdResolved, meetingId);
          if (!meeting) {
            send('error', { message: 'Meeting not found.' });
            break;
          }
          if (meeting.status !== lastStatus) {
            lastStatus = meeting.status;
            send('status', {
              status: meeting.status,
              summary: meeting.summary ?? null,
            });
          }
          if (TERMINAL_STATUSES.has(meeting.status)) {
            break;
          }
        } catch (err) {
          send('error', { message: err instanceof Error ? err.message : 'lookup failed' });
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }

      send('done', { meetingId });
      if (!closed) {
        closed = true;
        controller.close();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
