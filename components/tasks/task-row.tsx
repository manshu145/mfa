'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  deleteTaskAction,
  updateTaskAction,
} from '@/app/(app)/tasks/_actions';

export interface TaskRowData {
  id: string;
  title: string;
  description: string | null;
  status: 'todo' | 'in_progress' | 'blocked' | 'done';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueDate: string | null;
  projectName: string | null;
  assigneeName: string | null;
  aiPriorityScore: string | null;
  aiPriorityReason: string | null;
}

const STATUS_VARIANTS: Record<TaskRowData['status'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  todo: 'outline',
  in_progress: 'secondary',
  blocked: 'destructive',
  done: 'default',
};

const PRIORITY_VARIANTS: Record<TaskRowData['priority'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  low: 'outline',
  medium: 'secondary',
  high: 'default',
  urgent: 'destructive',
};

const STATUS_LABEL: Record<TaskRowData['status'], string> = {
  todo: 'Todo',
  in_progress: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
};

export function TaskRow({ task }: { task: TaskRowData }) {
  const [isPending, startTransition] = useTransition();

  function cycleStatus() {
    const next: TaskRowData['status'] =
      task.status === 'todo'
        ? 'in_progress'
        : task.status === 'in_progress'
          ? 'done'
          : task.status === 'done'
            ? 'todo'
            : 'todo';
    startTransition(async () => {
      const r = await updateTaskAction(task.id, { status: next });
      if (r.error) toast.error(r.error);
    });
  }

  function onDelete() {
    if (!confirm('Delete this task?')) return;
    startTransition(async () => {
      const r = await deleteTaskAction(task.id);
      if (r.error) toast.error(r.error);
    });
  }

  return (
    <li className="rounded-md border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-base font-medium">{task.title}</span>
            <Badge variant={STATUS_VARIANTS[task.status]} className="capitalize">
              {STATUS_LABEL[task.status]}
            </Badge>
            <Badge variant={PRIORITY_VARIANTS[task.priority]} className="capitalize">
              {task.priority}
            </Badge>
            {task.aiPriorityScore ? (
              <Badge
                variant="outline"
                title={task.aiPriorityReason ?? undefined}
                aria-label={`AI score ${task.aiPriorityScore}`}
              >
                AI {Math.round(Number(task.aiPriorityScore))}
              </Badge>
            ) : null}
          </div>
          {task.description ? (
            <p className="line-clamp-2 text-sm text-muted-foreground">{task.description}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {task.projectName ? `Project: ${task.projectName} · ` : ''}
            {task.assigneeName ? `Assignee: ${task.assigneeName} · ` : 'Unassigned · '}
            {task.dueDate ? `Due ${new Date(task.dueDate).toLocaleDateString()}` : 'No due date'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={cycleStatus} disabled={isPending}>
            Move
          </Button>
          <Button size="sm" variant="ghost" onClick={onDelete} disabled={isPending}>
            Delete
          </Button>
        </div>
      </div>
    </li>
  );
}
