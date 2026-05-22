'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { updateTaskAction } from '@/app/(app)/tasks/_actions';

export interface BoardTask {
  id: string;
  title: string;
  status: 'todo' | 'in_progress' | 'blocked' | 'done';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  aiPriorityScore: string | null;
  assigneeName: string | null;
  dueDate: string | null;
}

const COLUMNS: { status: BoardTask['status']; label: string }[] = [
  { status: 'todo', label: 'Todo' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'blocked', label: 'Blocked' },
  { status: 'done', label: 'Done' },
];

const PRIORITY_VARIANTS: Record<BoardTask['priority'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  low: 'outline',
  medium: 'secondary',
  high: 'default',
  urgent: 'destructive',
};

export function ProjectBoard({ tasks }: { tasks: BoardTask[] }) {
  const [isPending, startTransition] = useTransition();

  function move(taskId: string, status: BoardTask['status']) {
    startTransition(async () => {
      const r = await updateTaskAction(taskId, { status });
      if (r.error) toast.error(r.error);
    });
  }

  return (
    <div className="grid gap-4 md:grid-cols-4">
      {COLUMNS.map((col) => {
        const items = tasks.filter((t) => t.status === col.status);
        return (
          <div key={col.status} className="space-y-2 rounded-md border bg-muted/30 p-3">
            <div className="flex items-center justify-between text-sm font-medium">
              <span>{col.label}</span>
              <span className="text-xs text-muted-foreground">{items.length}</span>
            </div>
            <ul className="space-y-2" aria-label={`${col.label} tasks`}>
              {items.length === 0 ? (
                <li className="rounded-md border bg-background p-3 text-xs text-muted-foreground">
                  No tasks here.
                </li>
              ) : (
                items.map((t) => (
                  <li key={t.id} className="space-y-2 rounded-md border bg-background p-3">
                    <div className="text-sm font-medium">{t.title}</div>
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      <Badge variant={PRIORITY_VARIANTS[t.priority]} className="capitalize">
                        {t.priority}
                      </Badge>
                      {t.aiPriorityScore ? (
                        <Badge variant="outline">AI {Math.round(Number(t.aiPriorityScore))}</Badge>
                      ) : null}
                      {t.dueDate ? (
                        <span className="text-muted-foreground">
                          {new Date(t.dueDate).toLocaleDateString()}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {COLUMNS.filter((c) => c.status !== col.status).map((c) => (
                        <Button
                          key={c.status}
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          disabled={isPending}
                          onClick={() => move(t.id, c.status)}
                        >
                          → {c.label}
                        </Button>
                      ))}
                    </div>
                  </li>
                ))
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
