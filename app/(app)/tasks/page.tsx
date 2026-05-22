import Link from 'next/link';
import { CheckSquare } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { TaskForm } from '@/components/tasks/task-form';
import { TaskRow, type TaskRowData } from '@/components/tasks/task-row';
import { PrioritizeButton } from '@/components/tasks/prioritize-button';
import { listTasks } from '@/src/db/queries/tasks';
import { listProjects } from '@/src/db/queries/projects';
import { listOrgMembers } from '@/src/db/queries/profiles';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams?: Promise<{
    status?: string;
    project?: string;
    scope?: string;
  }>;
}

export default async function TasksPage({ searchParams }: PageProps) {
  const user = await requireSessionUser();
  const params = (await searchParams) ?? {};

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
            <CardDescription>
              Once you create or join an organisation, your tasks will appear here.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  let rawTasks: Awaited<ReturnType<typeof listTasks>> = [];
  let projectRows: Awaited<ReturnType<typeof listProjects>> = [];
  let memberRows: Awaited<ReturnType<typeof listOrgMembers>> = [];
  let lookupError: string | null = null;
  try {
    const filters: Parameters<typeof listTasks>[1] = {};
    const validStatuses = ['todo', 'in_progress', 'blocked', 'done'] as const;
    if (params.status && (validStatuses as readonly string[]).includes(params.status)) {
      filters.status = params.status as (typeof validStatuses)[number];
    }
    if (params.project) filters.projectId = params.project;
    if (params.scope === 'mine') filters.assigneeId = user.id;
    rawTasks = await listTasks(orgId, filters);
    projectRows = await listProjects(orgId, { status: 'active' });
    memberRows = await listOrgMembers(orgId);
  } catch (err) {
    lookupError = err instanceof Error ? err.message : 'Failed to load tasks.';
  }

  const projectsById = new Map(projectRows.map((p) => [p.id, p.name]));
  const membersById = new Map(memberRows.map((m) => [m.userId, m.fullName]));

  const tasks: TaskRowData[] = rawTasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description ?? null,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate ? new Date(t.dueDate as unknown as Date).toISOString() : null,
    projectName: t.projectId ? (projectsById.get(t.projectId) ?? null) : null,
    assigneeName: t.assigneeId ? (membersById.get(t.assigneeId) ?? null) : null,
    aiPriorityScore: t.aiPriorityScore ? String(t.aiPriorityScore) : null,
    aiPriorityReason: t.aiPriorityReason ?? null,
  }));

  const isMine = params.scope === 'mine';
  const projectFilter = params.project ?? '';

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <CheckSquare className="h-7 w-7 text-primary" aria-hidden="true" />
            Tasks
          </h1>
          <p className="text-muted-foreground">
            Track work and let Memora score what to focus on first.
          </p>
        </div>
        <PrioritizeButton
          scope={isMine ? 'mine' : projectFilter ? 'project' : 'all'}
          projectId={projectFilter || undefined}
        />
      </header>

      <nav aria-label="Task filters" className="flex flex-wrap items-center gap-2 text-sm">
        <Button asChild variant={isMine ? 'default' : 'outline'} size="sm">
          <Link href="/tasks?scope=mine">My tasks</Link>
        </Button>
        <Button asChild variant={!isMine && !projectFilter ? 'default' : 'outline'} size="sm">
          <Link href="/tasks">All</Link>
        </Button>
        <span className="ml-2 text-muted-foreground">Status:</span>
        {(['todo', 'in_progress', 'blocked', 'done'] as const).map((s) => (
          <Button
            key={s}
            asChild
            size="sm"
            variant={params.status === s ? 'default' : 'ghost'}
          >
            <Link
              href={`/tasks?status=${s}${isMine ? '&scope=mine' : ''}${
                projectFilter ? `&project=${projectFilter}` : ''
              }`}
            >
              {s.replace('_', ' ')}
            </Link>
          </Button>
        ))}
      </nav>

      <section className="grid gap-6 md:grid-cols-[2fr_1fr]">
        <div>
          {lookupError ? (
            <Card>
              <CardHeader>
                <CardTitle>Could not load tasks</CardTitle>
                <CardDescription>{lookupError}</CardDescription>
              </CardHeader>
            </Card>
          ) : tasks.length === 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>No tasks yet</CardTitle>
                <CardDescription>
                  Use the form on the right to create your first task. Memora will start scoring
                  priority once you have a few.
                </CardDescription>
              </CardHeader>
            </Card>
          ) : (
            <ul className="grid gap-3" aria-label="Task list">
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          )}
        </div>

        <aside>
          <h2 className="mb-3 text-lg font-semibold">New task</h2>
          <TaskForm
            projects={projectRows.map((p) => ({ id: p.id, name: p.name }))}
            members={memberRows.map((m) => ({ userId: m.userId, fullName: m.fullName }))}
            defaultProjectId={projectFilter || undefined}
          />
        </aside>
      </section>
    </div>
  );
}
