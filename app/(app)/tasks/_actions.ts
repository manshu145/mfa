'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  addDependency,
  createTask,
  deleteTask,
  DependencyCycleError,
  updateTask,
  type TaskPriority,
  type TaskStatus,
} from '@/src/db/queries/tasks';
import { prioritizeTasksForOrg } from '@/src/lib/insights/prioritize';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { PermissionError } from '@/src/lib/auth/permissions';
import { assertCanAction, type ActionKey } from '@/src/lib/auth/rbac';
import { requireSessionUser } from '@/src/lib/auth/session';
import { aiLimiter, defaultLimiter } from '@/src/lib/security/ratelimit';
import { sanitizeText } from '@/src/lib/security/sanitize';

interface ResolvedActor {
  userId: string;
  orgId: string;
}

async function resolveActor(
  actionKey: ActionKey,
): Promise<{ ok: true; actor: ResolvedActor } | { ok: false; error: string }> {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    return { ok: false, error: 'Database is not configured.' };
  }
  if (!orgId) {
    return {
      ok: false,
      error: 'You are not a member of any organization yet.',
    };
  }
  try {
    await assertCanAction(user.id, orgId, actionKey);
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: err.message };
    return { ok: false, error: 'Permission check failed.' };
  }
  return { ok: true, actor: { userId: user.id, orgId } };
}

export interface TaskMutationState {
  ok?: true;
  error?: string;
  fieldErrors?: Record<string, string>;
  taskId?: string;
}

const titleSchema = z.string().min(1, 'Title is required.').max(200);
const descriptionSchema = z.string().max(5_000).optional();
const idSchema = z.string().uuid('Invalid id.');
const statusSchema = z.enum(['todo', 'in_progress', 'blocked', 'done']);
const prioritySchema = z.enum(['low', 'medium', 'high', 'urgent']);
const optionalIdSchema = z
  .union([z.string().uuid(), z.literal(''), z.literal('none')])
  .optional();

function parseOptionalId(value: FormDataEntryValue | null): string | null {
  if (typeof value !== 'string' || value === '' || value === 'none') return null;
  const parsed = idSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseDueDate(value: FormDataEntryValue | null): Date | null {
  if (typeof value !== 'string' || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function createTaskAction(
  _prev: TaskMutationState | undefined,
  formData: FormData,
): Promise<TaskMutationState> {
  const actorResult = await resolveActor('task.create');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await defaultLimiter.limit(`task-create:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  const titleResult = titleSchema.safeParse(formData.get('title') ?? '');
  const descriptionResult = descriptionSchema.safeParse(
    typeof formData.get('description') === 'string'
      ? (formData.get('description') as string)
      : undefined,
  );

  const fieldErrors: Record<string, string> = {};
  if (!titleResult.success) {
    fieldErrors.title = titleResult.error.issues[0]?.message ?? 'Invalid title.';
  }
  if (!descriptionResult.success) {
    fieldErrors.description = 'Description is too long.';
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Please fix the errors below.', fieldErrors };
  }
  if (!titleResult.success) return { error: 'Invalid input.' };

  const projectId = parseOptionalId(formData.get('projectId'));
  const assigneeId = parseOptionalId(formData.get('assigneeId'));
  const status = (statusSchema.safeParse(formData.get('status') ?? 'todo').data ?? 'todo') as TaskStatus;
  const priority = (prioritySchema.safeParse(formData.get('priority') ?? 'medium').data ??
    'medium') as TaskPriority;
  const dueDate = parseDueDate(formData.get('dueDate'));

  try {
    const task = await createTask({
      orgId: actor.orgId,
      createdBy: actor.userId,
      title: sanitizeText(titleResult.data),
      description: descriptionResult.data
        ? sanitizeText(descriptionResult.data)
        : null,
      projectId,
      assigneeId,
      status,
      priority,
      dueDate,
    });
    revalidatePath('/tasks');
    if (projectId) revalidatePath(`/projects/${projectId}`);
    return { ok: true, taskId: task?.id };
  } catch {
    return { error: 'Could not create the task.' };
  }
}

const updatePatchSchema = z.object({
  title: titleSchema.optional(),
  description: z.string().max(5_000).nullable().optional(),
  status: statusSchema.optional(),
  priority: prioritySchema.optional(),
  projectId: optionalIdSchema,
  assigneeId: optionalIdSchema,
  dueDate: z.string().nullable().optional(),
});

export async function updateTaskAction(
  taskId: string,
  patch: z.input<typeof updatePatchSchema>,
): Promise<TaskMutationState> {
  const idParsed = idSchema.safeParse(taskId);
  if (!idParsed.success) return { error: 'Invalid task id.' };
  const parsed = updatePatchSchema.safeParse(patch);
  if (!parsed.success) {
    return { error: 'Invalid task patch.' };
  }

  const actorResult = await resolveActor('task.update');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;

  const limit = await defaultLimiter.limit(`task-update:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };

  try {
    await updateTask(actor.orgId, idParsed.data, {
      title: parsed.data.title ? sanitizeText(parsed.data.title) : undefined,
      description:
        parsed.data.description === undefined
          ? undefined
          : parsed.data.description
            ? sanitizeText(parsed.data.description)
            : null,
      status: parsed.data.status,
      priority: parsed.data.priority,
      projectId:
        parsed.data.projectId === undefined
          ? undefined
          : parsed.data.projectId === '' || parsed.data.projectId === 'none'
            ? null
            : parsed.data.projectId,
      assigneeId:
        parsed.data.assigneeId === undefined
          ? undefined
          : parsed.data.assigneeId === '' || parsed.data.assigneeId === 'none'
            ? null
            : parsed.data.assigneeId,
      dueDate:
        parsed.data.dueDate === undefined
          ? undefined
          : parsed.data.dueDate
            ? new Date(parsed.data.dueDate)
            : null,
    });
    revalidatePath('/tasks');
  } catch {
    return { error: 'Could not update the task.' };
  }
  return { ok: true };
}

export async function deleteTaskAction(taskId: string): Promise<TaskMutationState> {
  const idParsed = idSchema.safeParse(taskId);
  if (!idParsed.success) return { error: 'Invalid task id.' };
  const actorResult = await resolveActor('task.delete');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;
  const limit = await defaultLimiter.limit(`task-delete:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };
  try {
    await deleteTask(actor.orgId, idParsed.data);
    revalidatePath('/tasks');
  } catch {
    return { error: 'Could not delete the task.' };
  }
  return { ok: true };
}

export async function addTaskDependencyAction(
  taskId: string,
  dependsOnId: string,
): Promise<TaskMutationState> {
  const idA = idSchema.safeParse(taskId);
  const idB = idSchema.safeParse(dependsOnId);
  if (!idA.success || !idB.success) return { error: 'Invalid task ids.' };
  const actorResult = await resolveActor('task.addDependency');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;
  const limit = await defaultLimiter.limit(`task-dep:${actor.userId}`);
  if (!limit.success) return { error: 'Too many requests. Slow down a moment.' };
  try {
    await addDependency(actor.orgId, idA.data, idB.data);
    revalidatePath('/tasks');
  } catch (err) {
    if (err instanceof DependencyCycleError) {
      return { error: 'That dependency would create a cycle.' };
    }
    return { error: 'Could not add the dependency.' };
  }
  return { ok: true };
}

export async function prioritizeTasksAction(
  scope: 'all' | 'project' | 'mine',
  projectId?: string,
): Promise<TaskMutationState> {
  const actorResult = await resolveActor('task.prioritizeAi');
  if (!actorResult.ok) return { error: actorResult.error };
  const { actor } = actorResult;
  const limit = await aiLimiter.limit(`prioritize:${actor.userId}`);
  if (!limit.success) return { error: 'AI rate limit reached. Try again in a minute.' };
  try {
    await prioritizeTasksForOrg({
      orgId: actor.orgId,
      scope,
      projectId,
      userId: scope === 'mine' ? actor.userId : undefined,
    });
    revalidatePath('/tasks');
    if (projectId) revalidatePath(`/projects/${projectId}`);
  } catch {
    return { error: 'Could not run AI prioritisation.' };
  }
  return { ok: true };
}
