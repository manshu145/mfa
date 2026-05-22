import 'server-only';

import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { getDb } from '@/src/db';
import {
  taskDependencies,
  tasks,
  type taskPriorityEnum,
  type taskStatusEnum,
} from '@/src/db/schema';
import { DependencyCycleError, detectDependencyCycle } from '@/src/lib/tasks/cycle';

export { DependencyCycleError, detectDependencyCycle };

/**
 * Org-scoped CRUD for tasks + task dependencies. Every read/write filters
 * by `orgId`. Callers must already have called `assertCanAccessOrg(...)`
 * (typically via `assertCanAction(...)`) before invoking these helpers; the
 * orgId scoping below is defense in depth.
 */

export type TaskStatus = (typeof taskStatusEnum.enumValues)[number];
export type TaskPriority = (typeof taskPriorityEnum.enumValues)[number];

export interface CreateTaskInput {
  orgId: string;
  createdBy: string;
  title: string;
  description?: string | null;
  projectId?: string | null;
  assigneeId?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
}

export async function createTask(input: CreateTaskInput) {
  const db = getDb();
  const [row] = await db
    .insert(tasks)
    .values({
      orgId: input.orgId,
      createdBy: input.createdBy,
      title: input.title,
      description: input.description ?? null,
      projectId: input.projectId ?? null,
      assigneeId: input.assigneeId ?? null,
      status: input.status ?? 'todo',
      priority: input.priority ?? 'medium',
      dueDate: input.dueDate ?? null,
    })
    .returning();
  return row;
}

export async function getTaskById(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.id, id)))
    .limit(1);
  return row;
}

export interface ListTasksFilters {
  projectId?: string | null;
  assigneeId?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
}

export async function listTasks(orgId: string, filters: ListTasksFilters = {}) {
  const db = getDb();
  const conditions = [eq(tasks.orgId, orgId)];
  if (filters.projectId !== undefined && filters.projectId !== null) {
    conditions.push(eq(tasks.projectId, filters.projectId));
  }
  if (filters.assigneeId) conditions.push(eq(tasks.assigneeId, filters.assigneeId));
  if (filters.status) conditions.push(eq(tasks.status, filters.status));
  if (filters.priority) conditions.push(eq(tasks.priority, filters.priority));

  return db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(
      // AI score first (highest urgency floats), then due date, then created.
      desc(tasks.aiPriorityScore),
      asc(tasks.dueDate),
      desc(tasks.createdAt),
    );
}

export async function listOpenHighPriorityTasks(orgId: string, userId?: string) {
  const db = getDb();
  const conditions = [eq(tasks.orgId, orgId), or(eq(tasks.status, 'todo'), eq(tasks.status, 'in_progress'))!];
  if (userId) conditions.push(eq(tasks.assigneeId, userId));
  return db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(desc(tasks.aiPriorityScore), asc(tasks.dueDate))
    .limit(10);
}

export interface UpdateTaskPatch {
  title?: string;
  description?: string | null;
  projectId?: string | null;
  assigneeId?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
}

export async function updateTask(orgId: string, id: string, patch: UpdateTaskPatch) {
  const db = getDb();
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.projectId !== undefined) set.projectId = patch.projectId;
  if (patch.assigneeId !== undefined) set.assigneeId = patch.assigneeId;
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.priority !== undefined) set.priority = patch.priority;
  if (patch.dueDate !== undefined) set.dueDate = patch.dueDate;
  const [row] = await db
    .update(tasks)
    .set(set)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.id, id)))
    .returning();
  return row;
}

export async function deleteTask(orgId: string, id: string) {
  const db = getDb();
  const [row] = await db
    .delete(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.id, id)))
    .returning();
  return row;
}

/**
 * Persists an AI prioritisation result onto a task row. We store the raw
 * 0..100 score and a free-text reason. Callers should clamp before calling.
 */
export async function applyAiPriority(
  orgId: string,
  id: string,
  score: number,
  reason: string,
) {
  const db = getDb();
  const clamped = Math.max(0, Math.min(100, Math.round(score * 100) / 100));
  const [row] = await db
    .update(tasks)
    .set({
      aiPriorityScore: clamped.toFixed(2),
      aiPriorityReason: reason,
      updatedAt: new Date(),
    })
    .where(and(eq(tasks.orgId, orgId), eq(tasks.id, id)))
    .returning();
  return row;
}

/* -------------------------------------------------------------------------- */
/* Dependencies                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Returns true when adding `dependsOnId` as a blocker of `taskId` would
 * create a directed cycle. The pure helper lives in
 * `src/lib/tasks/cycle.ts`; we re-export it from this module so callers
 * have a single import surface.
 */

export async function addDependency(orgId: string, taskId: string, dependsOnId: string) {
  if (taskId === dependsOnId) {
    throw new DependencyCycleError(taskId, dependsOnId);
  }
  const db = getDb();
  // Make sure both tasks belong to the same org. We check via id+orgId
  // lookups; a simpler join would also work but explicit checks make the
  // failure mode obvious.
  const owners = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), inArray(tasks.id, [taskId, dependsOnId])));
  if (owners.length < 2) {
    throw new Error('Both tasks must belong to the same organisation.');
  }

  // Pull existing edges scoped by org via a join on tasks.
  const existing = await db
    .select({ taskId: taskDependencies.taskId, dependsOnId: taskDependencies.dependsOnId })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
    .where(eq(tasks.orgId, orgId));

  if (detectDependencyCycle(taskId, dependsOnId, existing)) {
    throw new DependencyCycleError(taskId, dependsOnId);
  }

  await db
    .insert(taskDependencies)
    .values({ taskId, dependsOnId })
    .onConflictDoNothing();
}

export async function removeDependency(orgId: string, taskId: string, dependsOnId: string) {
  const db = getDb();
  // Guard: only allow if the task belongs to the org.
  const [owner] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.id, taskId)))
    .limit(1);
  if (!owner) return;
  await db
    .delete(taskDependencies)
    .where(
      and(
        eq(taskDependencies.taskId, taskId),
        eq(taskDependencies.dependsOnId, dependsOnId),
      ),
    );
}

export async function listDependencies(orgId: string, taskId: string) {
  const db = getDb();
  const [owner] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.id, taskId)))
    .limit(1);
  if (!owner) return [];
  return db
    .select({
      dependsOnId: taskDependencies.dependsOnId,
      title: tasks.title,
      status: tasks.status,
    })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.dependsOnId))
    .where(eq(taskDependencies.taskId, taskId));
}

export async function listAllOrgDependencies(orgId: string) {
  const db = getDb();
  return db
    .select({
      taskId: taskDependencies.taskId,
      dependsOnId: taskDependencies.dependsOnId,
    })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
    .where(eq(tasks.orgId, orgId));
}

export async function listCompletedTasksSince(orgId: string, since: Date, userId?: string) {
  const db = getDb();
  const conditions = [
    eq(tasks.orgId, orgId),
    eq(tasks.status, 'done'),
    sql`${tasks.updatedAt} >= ${since}`,
  ];
  if (userId) conditions.push(eq(tasks.assigneeId, userId));
  return db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(desc(tasks.updatedAt))
    .limit(50);
}

export async function listOverdueTasks(orgId: string, asOf: Date, userId?: string) {
  const db = getDb();
  const conditions = [
    eq(tasks.orgId, orgId),
    or(eq(tasks.status, 'todo'), eq(tasks.status, 'in_progress'), eq(tasks.status, 'blocked'))!,
    sql`${tasks.dueDate} is not null and ${tasks.dueDate} < ${asOf}`,
  ];
  if (userId) conditions.push(eq(tasks.assigneeId, userId));
  return db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(asc(tasks.dueDate))
    .limit(50);
}
