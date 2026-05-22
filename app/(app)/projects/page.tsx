import Link from 'next/link';
import { ArrowRight, FolderKanban } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ProjectCreateForm } from '@/components/projects/project-create-form';
import { listProjects } from '@/src/db/queries/projects';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

function relative(value: Date | string | null | undefined): string {
  if (!value) return 'just now';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'recently';
  return formatDistanceToNow(d, { addSuffix: true });
}

export default async function ProjectsPage() {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }

  let rows: Awaited<ReturnType<typeof listProjects>> = [];
  let lookupError: string | null = null;
  if (orgId) {
    try {
      rows = await listProjects(orgId, {});
    } catch (err) {
      lookupError = err instanceof Error ? err.message : 'Failed to load projects.';
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
          <FolderKanban className="h-7 w-7 text-primary" aria-hidden="true" />
          Projects
        </h1>
        <p className="text-muted-foreground">
          Group tasks under a project to track delivery against goals.
        </p>
      </header>

      {!orgId ? (
        <Card>
          <CardHeader>
            <CardTitle>No active organization</CardTitle>
            <CardDescription>
              Once you create or join an organisation, your projects will appear here.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <section className="grid gap-6 md:grid-cols-[2fr_1fr]">
          <div>
            {lookupError ? (
              <Card>
                <CardHeader>
                  <CardTitle>Could not load projects</CardTitle>
                  <CardDescription>{lookupError}</CardDescription>
                </CardHeader>
              </Card>
            ) : rows.length === 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle>No projects yet</CardTitle>
                  <CardDescription>
                    Create your first project on the right to start grouping tasks.
                  </CardDescription>
                </CardHeader>
              </Card>
            ) : (
              <ul className="grid gap-3" aria-label="Project list">
                {rows.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="group flex items-center justify-between gap-4 rounded-md border bg-card p-4 transition-colors hover:bg-accent"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-base font-medium">{p.name}</span>
                          <Badge variant={p.status === 'archived' ? 'outline' : 'secondary'}>
                            {p.status}
                          </Badge>
                        </div>
                        {p.description ? (
                          <p className="line-clamp-1 text-sm text-muted-foreground">
                            {p.description}
                          </p>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          {p.taskCount} task{p.taskCount === 1 ? '' : 's'} · created{' '}
                          {relative(p.createdAt)}
                        </p>
                      </div>
                      <ArrowRight
                        className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <aside>
            <h2 className="mb-3 text-lg font-semibold">New project</h2>
            <ProjectCreateForm />
          </aside>
        </section>
      )}
    </div>
  );
}
