import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, FolderKanban } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ProjectBoard } from '@/components/projects/project-board';
import { PrioritizeButton } from '@/components/tasks/prioritize-button';
import { TaskForm } from '@/components/tasks/task-form';
import { getProjectById } from '@/src/db/queries/projects';
import { listTasks } from '@/src/db/queries/tasks';
import { listProjects } from '@/src/db/queries/projects';
import { listOrgMembers } from '@/src/db/queries/profiles';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ProjectDetailPage({ params }: PageProps) {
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
            <CardDescription>
              You need to be a member of an organisation to view projects.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  let project;
  let projectRows: Awaited<ReturnType<typeof listProjects>> = [];
  let memberRows: Awaited<ReturnType<typeof listOrgMembers>> = [];
  let taskRows: Awaited<ReturnType<typeof listTasks>> = [];
  let lookupError: string | null = null;
  try {
    project = await getProjectById(orgId, id);
    if (project) {
      [taskRows, projectRows, memberRows] = await Promise.all([
        listTasks(orgId, { projectId: id }),
        listProjects(orgId, { status: 'active' }),
        listOrgMembers(orgId),
      ]);
    }
  } catch (err) {
    lookupError = err instanceof Error ? err.message : 'Failed to load project.';
  }

  if (lookupError) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>Could not load project</CardTitle>
            <CardDescription>{lookupError}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }
  if (!project) notFound();

  const membersById = new Map(memberRows.map((m) => [m.userId, m.fullName]));
  const boardTasks = taskRows.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    aiPriorityScore: t.aiPriorityScore ? String(t.aiPriorityScore) : null,
    assigneeName: t.assigneeId ? (membersById.get(t.assigneeId) ?? null) : null,
    dueDate: t.dueDate ? new Date(t.dueDate as unknown as Date).toISOString() : null,
  }));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href="/projects">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All projects
          </Link>
        </Button>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <FolderKanban className="h-6 w-6 text-primary" aria-hidden="true" />
            {project.name}
            <Badge variant={project.status === 'archived' ? 'outline' : 'secondary'}>
              {project.status}
            </Badge>
          </h1>
          {project.description ? (
            <p className="max-w-2xl text-sm text-muted-foreground">{project.description}</p>
          ) : null}
        </div>
        <PrioritizeButton scope="project" projectId={project.id} />
      </header>

      <ProjectBoard tasks={boardTasks} />

      <section>
        <h2 className="mb-3 text-lg font-semibold">Add a task to this project</h2>
        <div className="max-w-xl">
          <TaskForm
            projects={projectRows.map((p) => ({ id: p.id, name: p.name }))}
            members={memberRows.map((m) => ({ userId: m.userId, fullName: m.fullName }))}
            defaultProjectId={project.id}
          />
        </div>
      </section>
    </div>
  );
}
