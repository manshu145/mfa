'use client';

import { useTransition } from 'react';
import { CalendarDays, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { generateMyDailySummaryAction } from '@/app/(app)/dashboard/_actions';

export interface DailySummaryCardProps {
  date: string;
  summary: string | null;
  highlights: { type: string; text: string }[];
}

export function DailySummaryCard({ date, summary, highlights }: DailySummaryCardProps) {
  const [isPending, startTransition] = useTransition();

  function onClick() {
    startTransition(async () => {
      const r = await generateMyDailySummaryAction();
      if (r.error) toast.error(r.error);
      else toast.success('Daily summary refreshed.');
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" />
            Daily summary
          </CardTitle>
          <CardDescription>
            {date} · A digest of your meetings, tasks, and overdue items.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={onClick} disabled={isPending}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {isPending ? 'Generating...' : summary ? 'Refresh' : 'Generate'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {summary ? (
          <div className="space-y-3">
            <pre className="whitespace-pre-wrap font-sans text-sm text-foreground">{summary}</pre>
            {highlights.length > 0 ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {highlights.map((h, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 rounded-md border bg-muted/30 p-2 text-xs"
                  >
                    <Badge variant="outline" className="capitalize">
                      {h.type}
                    </Badge>
                    <span>{h.text}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Click Generate to build today&apos;s digest from your recent activity.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
