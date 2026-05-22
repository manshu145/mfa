'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import {
  archiveProject,
  createProject,
  deleteProject,
  unarchiveProject,
  updateProject,
} from '@/src/db/queries/projects';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { PermissionError } from '@/src/lib/auth/permissions';
import { assertCanAction, type ActionKey } from '@/src/lib/auth/rbac';
import { requireSessionUser } from '@/src/lib/auth/session';
import { defaultLimiter } from '@/src/lib/security/ratelimit';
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
  if (!orgId) return { ok: false, error: 'You are not a member of any organization yet.' };
  try {
    await assertCanAction(user.id, orgId, actionKey);
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: err.message };
    return { ok: false, error: 'Permission check failed.' };
  }
  return { ok: true, actor: { userId: user.id, orgId } };
}

export interface ProjectMutationState {
  ok?: true;
  error?: string;
  fieldErrors?: Record<string, string>;
  projectId?: string;
}

const nameSchema = z.string().min(1, 'Name is required.').max(120);
const descriptionSchema = z.string().max(2_000).optional();
const idSchema = z.string().uuid();

export async function createProjectAction(
  _prev: ProjectMutationState | undefined,
  formData: FormData,
): Promise<ProjectMutationState> {
  const actor = await resolveActor('project.create');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`project-create:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests.' };

  const nameResult = nameSchema.safeParse(formData.get('name') ?? '');
  const descResult = descriptionSchema.safeParse(
    typeof formData.get('description') === 'string'
      ? (formData.get('description') as string)
      : undefined,
  );
  const fieldErrors: Record<string, string> = {};
  if (!nameResult.success) fieldErrors.name = nameResult.error.issues[0]?.message ?? 'Invalid.';
  if (!descResult.success) fieldErrors.description = 'Description is too long.';
  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Please fix the errors below.', fieldErrors };
  }
  if (!nameResult.success) return { error: 'Invalid input.' };

  let projectId: string | undefined;
  try {
    const row = await createProject({
      orgId: actor.actor.orgId,
      createdBy: actor.actor.userId,
      name: sanitizeText(nameResult.data),
      description: descResult.data ? sanitizeText(descResult.data) : null,
    });
    projectId = row?.id;
  } catch {
    return { error: 'Could not create the project.' };
  }
  revalidatePath('/projects');
  if (projectId) {
    redirect(`/projects/${projectId}`);
  }
  return { ok: true, projectId };
}

export async function updateProjectAction(
  projectId: string,
  patch: { name?: string; description?: string | null },
): Promise<ProjectMutationState> {
  const idParsed = idSchema.safeParse(projectId);
  if (!idParsed.success) return { error: 'Invalid project id.' };
  const actor = await resolveActor('project.update');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`project-update:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests.' };
  try {
    await updateProject(actor.actor.orgId, idParsed.data, {
      name: patch.name ? sanitizeText(patch.name).slice(0, 120) : undefined,
      description:
        patch.description === undefined
          ? undefined
          : patch.description
            ? sanitizeText(patch.description).slice(0, 2_000)
            : null,
    });
    revalidatePath('/projects');
    revalidatePath(`/projects/${idParsed.data}`);
  } catch {
    return { error: 'Could not update the project.' };
  }
  return { ok: true };
}

export async function archiveProjectAction(projectId: string): Promise<ProjectMutationState> {
  const idParsed = idSchema.safeParse(projectId);
  if (!idParsed.success) return { error: 'Invalid project id.' };
  const actor = await resolveActor('project.archive');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`project-archive:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests.' };
  try {
    await archiveProject(actor.actor.orgId, idParsed.data);
    revalidatePath('/projects');
  } catch {
    return { error: 'Could not archive the project.' };
  }
  return { ok: true };
}

export async function unarchiveProjectAction(projectId: string): Promise<ProjectMutationState> {
  const idParsed = idSchema.safeParse(projectId);
  if (!idParsed.success) return { error: 'Invalid project id.' };
  const actor = await resolveActor('project.archive');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`project-unarchive:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests.' };
  try {
    await unarchiveProject(actor.actor.orgId, idParsed.data);
    revalidatePath('/projects');
  } catch {
    return { error: 'Could not unarchive the project.' };
  }
  return { ok: true };
}

export async function deleteProjectAction(projectId: string): Promise<ProjectMutationState> {
  const idParsed = idSchema.safeParse(projectId);
  if (!idParsed.success) return { error: 'Invalid project id.' };
  const actor = await resolveActor('project.delete');
  if (!actor.ok) return { error: actor.error };
  const limit = await defaultLimiter.limit(`project-delete:${actor.actor.userId}`);
  if (!limit.success) return { error: 'Too many requests.' };
  try {
    await deleteProject(actor.actor.orgId, idParsed.data);
    revalidatePath('/projects');
  } catch {
    return { error: 'Could not delete the project.' };
  }
  redirect('/projects');
}
