import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { KnowledgeChat } from '@/components/knowledge/chat';
import { getDocument, listChunksForDocument } from '@/src/db/queries/knowledge';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

function formatRelative(value: Date | string | null | undefined): string {
  if (!value) return 'just now';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'recently';
  return formatDistanceToNow(d, { addSuffix: true });
}

export default async function KnowledgeDocumentPage({ params }: PageProps) {
  const { id } = await params;
  const user = await requireSessionUser();

  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }
  if (!orgId) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>No active organization</CardTitle>
            <CardDescription>You need an organisation to view documents.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  let document;
  let chunks: Awaited<ReturnType<typeof listChunksForDocument>> = [];
  let lookupError: string | null = null;

  try {
    document = await getDocument(orgId, id);
    if (document) {
      chunks = await listChunksForDocument(orgId, id);
    }
  } catch (err) {
    lookupError = err instanceof Error ? err.message : 'Lookup failed.';
  }

  if (lookupError) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>Could not load document</CardTitle>
            <CardDescription>{lookupError}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (!document) {
    notFound();
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[2fr_1fr]">
      <div className="space-y-6">
        <header className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <Button asChild variant="ghost" size="sm">
              <Link href="/knowledge">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                All documents
              </Link>
            </Button>
            <h1 className="text-2xl font-semibold tracking-tight">{document.title}</h1>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline" className="capitalize">
                {document.status}
              </Badge>
              <span className="capitalize">{document.sourceType}</span>
              <span aria-hidden="true">{'\u00b7'}</span>
              <span>Added {formatRelative(document.createdAt)}</span>
              {document.tokenCount ? (
                <>
                  <span aria-hidden="true">{'\u00b7'}</span>
                  <span>~{document.tokenCount} tokens</span>
                </>
              ) : null}
            </div>
          </div>
        </header>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Indexed chunks</CardTitle>
            <CardDescription>
              {chunks.length === 0
                ? 'No chunks yet. The indexer may still be running, or it failed.'
                : `${chunks.length} chunk${chunks.length === 1 ? '' : 's'} indexed. Click a citation in the chat to scroll to its source.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              {chunks.map((c) => (
                <li
                  key={c.id}
                  id={`chunk-${c.id}`}
                  className="rounded-md border bg-card p-3 text-sm leading-relaxed transition-shadow"
                >
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">#{c.idx + 1}</span>
                    {c.tokenCount ? <span>~{c.tokenCount} tokens</span> : null}
                  </div>
                  <p className="whitespace-pre-wrap text-muted-foreground">{c.content}</p>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-6 lg:h-[calc(100vh-3rem)]">
        <KnowledgeChat
          documentId={document.id}
          heading="Ask about this document"
          description="Answers are scoped to this document only."
        />
      </aside>
    </div>
  );
}
