'use client';

import { useTransition } from 'react';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { prioritizeTasksAction } from '@/app/(app)/tasks/_actions';

export function PrioritizeButton({
  scope,
  projectId,
}: {
  scope: 'all' | 'project' | 'mine';
  projectId?: string;
}) {
  const [isPending, startTransition] = useTransition();

  function onClick() {
    startTransition(async () => {
      const r = await prioritizeTasksAction(scope, projectId);
      if (r.error) toast.error(r.error);
      else toast.success('Tasks reprioritised.');
    });
  }

  return (
    <Button variant="outline" onClick={onClick} disabled={isPending}>
      <Sparkles className="h-4 w-4" aria-hidden="true" />
      {isPending ? 'Scoring...' : 'AI prioritise'}
    </Button>
  );
}
