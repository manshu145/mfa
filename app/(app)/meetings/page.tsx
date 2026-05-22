import Link from 'next/link';
import { ArrowRight, Mic, Plus } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { listMeetings, type MeetingStatus } from '@/src/db/queries/meetings';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

const STATUS_VARIANTS: Record<MeetingStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'outline',
  transcribing: 'secondary',
  summarizing: 'secondary',
  ready: 'default',
  failed: 'destructive',
};

function formatRelative(value: Date | string | null | undefined): string {
  if (!value) return 'just now';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'recently';
  return formatDistanceToNow(d, { addSuffix: true });
}

interface PageProps {
  searchParams?: Promise<{ page?: string }>;
}

export default async function MeetingsPage({ searchParams }: PageProps) {
  const user = await requireSessionUser();
  const params = (await searchParams) ?? {};
  const page = Math.max(Number.parseInt(params.page ?? '1', 10) || 1, 1);

  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }

  let rows: Awaited<ReturnType<typeof listMeetings>>['rows'] = [];
  let total = 0;
  let lookupError: string | null = null;
  if (orgId) {
    try {
      const result = await listMeetings(orgId, { page, pageSize: PAGE_SIZE });
      rows = result.rows;
      total = result.total;
    } catch (err) {
      lookupError = err instanceof Error ? err.message : 'Failed to load meetings.';
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <Mic className="h-7 w-7 text-primary" aria-hidden="true" />
            Meetings
          </h1>
          <p className="text-muted-foreground">
            Upload audio or paste a transcript. Memora extracts a summary and action items.
          </p>
        </div>
        <Button asChild>
          <Link href="/meetings/new">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New meeting
          </Link>
        </Button>
      </header>

      {!orgId ? (
        <Card>
          <CardHeader>
            <CardTitle>No active organization</CardTitle>
            <CardDescription>
              Once you create or join an organisation, your meetings will appear here.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : lookupError ? (
        <Card>
          <CardHeader>
            <CardTitle>Could not load meetings</CardTitle>
            <CardDescription>{lookupError}</CardDescription>
          </CardHeader>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No meetings yet</CardTitle>
            <CardDescription>
              Drop in an audio file or paste a transcript to get a structured summary and a list
              of action items in seconds.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/meetings/new">
                Upload your first meeting
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <ul className="grid gap-3" aria-label="Meeting list">
            {rows.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/meetings/${m.id}`}
                  className="group flex items-center justify-between gap-4 rounded-md border bg-card p-4 transition-colors hover:bg-accent"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="truncate text-base font-medium">{m.title}</div>
                    <div className="text-xs text-muted-foreground">
                      Created {formatRelative(m.createdAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant={STATUS_VARIANTS[m.status]} className="capitalize">
                      {m.status}
                    </Badge>
                    <ArrowRight
                      className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          {totalPages > 1 ? (
            <nav className="flex items-center justify-between pt-2" aria-label="Pagination">
              <Button
                asChild
                variant="ghost"
                size="sm"
                disabled={page <= 1}
                aria-disabled={page <= 1}
              >
                <Link href={`/meetings?page=${Math.max(1, page - 1)}`}>Previous</Link>
              </Button>
              <span className="text-xs text-muted-foreground">
                Page {page} of {totalPages}
              </span>
              <Button
                asChild
                variant="ghost"
                size="sm"
                disabled={page >= totalPages}
                aria-disabled={page >= totalPages}
              >
                <Link href={`/meetings?page=${Math.min(totalPages, page + 1)}`}>Next</Link>
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
