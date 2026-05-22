import Link from 'next/link';
import { ArrowRight, BookOpen, MessagesSquare, Plus } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { listDocuments, type KnowledgeDocStatus } from '@/src/db/queries/knowledge';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

const STATUS_VARIANTS: Record<
  KnowledgeDocStatus,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  pending: 'outline',
  indexing: 'secondary',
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
  searchParams?: Promise<{ page?: string; q?: string }>;
}

export default async function KnowledgePage({ searchParams }: PageProps) {
  const user = await requireSessionUser();
  const params = (await searchParams) ?? {};
  const page = Math.max(Number.parseInt(params.page ?? '1', 10) || 1, 1);
  const q = (params.q ?? '').trim();

  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }

  let rows: Awaited<ReturnType<typeof listDocuments>>['rows'] = [];
  let total = 0;
  let lookupError: string | null = null;
  if (orgId) {
    try {
      const result = await listDocuments(orgId, { page, pageSize: PAGE_SIZE, search: q });
      rows = result.rows;
      total = result.total;
    } catch (err) {
      lookupError = err instanceof Error ? err.message : 'Failed to load documents.';
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <BookOpen className="h-7 w-7 text-primary" aria-hidden="true" />
            Knowledge base
          </h1>
          <p className="text-muted-foreground">
            Paste docs or upload markdown. Memora chunks, embeds, and lets you ask questions
            with cited answers.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline">
            <Link href="/knowledge/chat">
              <MessagesSquare className="h-4 w-4" aria-hidden="true" />
              Ask
            </Link>
          </Button>
          <Button asChild>
            <Link href="/knowledge/new">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add document
            </Link>
          </Button>
        </div>
      </header>

      <form
        action="/knowledge"
        method="get"
        className="flex items-center gap-2"
        role="search"
        aria-label="Search knowledge base"
      >
        <Input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search by title"
          className="max-w-sm"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
        {q ? (
          <Button asChild type="button" variant="ghost">
            <Link href="/knowledge">Clear</Link>
          </Button>
        ) : null}
      </form>

      {!orgId ? (
        <Card>
          <CardHeader>
            <CardTitle>No active organization</CardTitle>
            <CardDescription>
              Once you create or join an organisation, your documents will appear here.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : lookupError ? (
        <Card>
          <CardHeader>
            <CardTitle>Could not load documents</CardTitle>
            <CardDescription>{lookupError}</CardDescription>
          </CardHeader>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{q ? 'No matches' : 'No documents yet'}</CardTitle>
            <CardDescription>
              {q
                ? 'Try a different search term.'
                : 'Add your first runbook, design doc, or pasted notes to start building your second brain.'}
            </CardDescription>
          </CardHeader>
          {!q ? (
            <CardContent>
              <Button asChild variant="outline">
                <Link href="/knowledge/new">
                  Add your first document
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </CardContent>
          ) : null}
        </Card>
      ) : (
        <>
          <ul className="grid gap-3" aria-label="Document list">
            {rows.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/knowledge/${d.id}`}
                  className="group flex items-center justify-between gap-4 rounded-md border bg-card p-4 transition-colors hover:bg-accent"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="truncate text-base font-medium">{d.title}</div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="capitalize">{d.sourceType}</span>
                      <span aria-hidden="true">{'\u00b7'}</span>
                      <span>Added {formatRelative(d.createdAt)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant={STATUS_VARIANTS[d.status]} className="capitalize">
                      {d.status}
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
                <Link
                  href={`/knowledge?page=${Math.max(1, page - 1)}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
                >
                  Previous
                </Link>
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
                <Link
                  href={`/knowledge?page=${Math.min(totalPages, page + 1)}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
                >
                  Next
                </Link>
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
