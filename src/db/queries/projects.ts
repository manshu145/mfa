import 'server-only';

import { and, desc, eq, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import { projects, tasks, type projectStatusEnum } from '@/src/db/schema';

/**
 * Org-scoped CRUD for projects. Every read/write filters by `orgId`.
 * Callers must already have called `assertCanAccessOrg(...)` (typically via
 * `assertCanAction(...)`) for the Supabase user before invoking these
 * helpers; the orgId scoping below is defense in depth.
 */

export type ProjectStatus = (typeof projectStatusEnum.enumValues)[number];

export interface CreateProjectInput {
  orgId: string;
  createdBy: string;
  name: string;
  description?: string | null;
}

export async function createProject(input: CreateProjectInput) {
  const db = getDb();
  const [row] = await db
    .insert(projects)
    .values({
      orgId: input.orgId,
      createdBy: input.createdBy,
      name: input.name,
      description: input.description ?? null,
    })
    .returning();
  return row;
}

export async function getProjectById(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
    .limit(1);
  return row;
}

export interface ListProjectsOpts {
  status?: ProjectStatus;
}

export async function listProjects(orgId: string, opts: ListProjectsOpts = {}) {
  const db = getDb();
  const conditions = [eq(projects.orgId, orgId)];
  if (opts.status) conditions.push(eq(projects.status, opts.status));

  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      status: projects.status,
      createdAt: projects.createdAt,
      taskCount: sql<number>`(
        select count(*)::int from ${tasks}
        where ${tasks.projectId} = ${projects.id} and ${tasks.orgId} = ${projects.orgId}
      )`,
    })
    .from(projects)
    .where(and(...conditions))
    .orderBy(desc(projects.createdAt));
  return rows;
}

export async function archiveProject(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .update(projects)
    .set({ status: 'archived' })
    .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
    .returning();
  return row;
}

export async function unarchiveProject(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .update(projects)
    .set({ status: 'active' })
    .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
    .returning();
  return row;
}

export async function updateProject(
  orgId: string,
  id: string,
  patch: { name?: string; description?: string | null },
) {
  const db = getDb();
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.description !== undefined) set.description = patch.description;
  if (Object.keys(set).length === 0) return getProjectById(orgId, id);
  const [row] = await db
    .update(projects)
    .set(set)
    .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
    .returning();
  return row;
}

export async function deleteProject(orgId: string, id: string) {
  const db = getDb();
  // Tasks have onDelete: 'set null' on projectId, so deleting the project
  // simply detaches the tasks.
  const [row] = await db
    .delete(projects)
    .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
    .returning();
  return row;
}
