'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, ChevronDown, ChevronUp, ListChecks, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';

import {
  linkActionItemToTaskAction,
  markActionItemDoneAction,
} from '@/app/(app)/meetings/_actions';

type MeetingStatus = 'pending' | 'transcribing' | 'summarizing' | 'ready' | 'failed';
type ActionItemStatus = 'open' | 'done' | 'cancelled';

const STATUS_LABEL: Record<MeetingStatus, string> = {
  pending: 'Queued',
  transcribing: 'Transcribing',
  summarizing: 'Summarising',
  ready: 'Ready',
  failed: 'Failed',
};

const STATUS_VARIANT: Record<MeetingStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'outline',
  transcribing: 'secondary',
  summarizing: 'secondary',
  ready: 'default',
  failed: 'destructive',
};

const TERMINAL: ReadonlySet<MeetingStatus> = new Set(['ready', 'failed']);

interface MeetingDTO {
  id: string;
  title: string;
  status: MeetingStatus;
  summary: string | null;
  audioUrl: string | null;
  createdAt: string;
}

interface TranscriptSegmentDTO {
  id: string;
  speaker: string | null;
  text: string;
  startMs: number;
}

interface ActionItemDTO {
  id: string;
  title: string;
  description: string | null;
  status: ActionItemStatus;
  linkedTaskId: string | null;
}

interface MeetingDetailProps {
  meeting: MeetingDTO;
  transcript: TranscriptSegmentDTO[];
  actionItems: ActionItemDTO[];
}

export function MeetingDetail({ meeting, transcript, actionItems }: MeetingDetailProps) {
  const router = useRouter();
  const [status, setStatus] = useState<MeetingStatus>(meeting.status);
  const [summary, setSummary] = useState<string | null>(meeting.summary);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [kickedOff, setKickedOff] = useState(false);

  // Kick off processing once when the meeting is still pending or
  // summarising. Using a ref-style guard avoids React strict mode double-fire.
  useEffect(() => {
    if (kickedOff) return;
    if (status !== 'pending' && status !== 'summarizing') return;
    setKickedOff(true);
    fetch(`/api/meetings/${meeting.id}/process`, { method: 'POST' }).catch(() => {
      toast.error('Could not start processing. Try refreshing the page.');
    });
  }, [kickedOff, meeting.id, status]);

  // Subscribe to the live status SSE stream while not terminal. When the
  // stream closes (or errors), fall back to a single router.refresh to pick
  // up final values.
  useEffect(() => {
    if (TERMINAL.has(status)) return;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    let source: EventSource | null = null;
    try {
      source = new EventSource(`/api/meetings/${meeting.id}/stream`);
      source.addEventListener('status', (evt) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((evt as MessageEvent).data) as {
            status: MeetingStatus;
            summary: string | null;
          };
          setStatus(data.status);
          if (data.summary) setSummary(data.summary);
          if (TERMINAL.has(data.status)) {
            router.refresh();
          }
        } catch {
          // Ignore malformed events.
        }
      });
      source.addEventListener('done', () => {
        if (!cancelled) router.refresh();
      });
      source.addEventListener('error', () => {
        // EventSource auto-retries on transient failures; for offline /
        // misconfigured environments we fall back to long-polling below.
      });
    } catch {
      source = null;
    }

    if (!source) {
      pollTimer = setInterval(async () => {
        if (cancelled) return;
        try {
          router.refresh();
        } catch {
          // ignore
        }
      }, 2_500);
    }

    return () => {
      cancelled = true;
      source?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [meeting.id, router, status]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{meeting.title}</h1>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>
            <span>Created {new Date(meeting.createdAt).toLocaleString()}</span>
          </div>
        </div>
      </header>

      {meeting.audioUrl ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Audio</CardTitle>
          </CardHeader>
          <CardContent>
            <audio controls preload="metadata" src={meeting.audioUrl} className="w-full" />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Summary</CardTitle>
          <CardDescription>
            {status === 'failed'
              ? 'Processing failed. Open the audit log or try again.'
              : 'Generated by the AI fallback chain (OpenAI -> Anthropic -> Groq).'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {summary ? (
            <article className="prose prose-sm max-w-none whitespace-pre-wrap text-foreground">
              {summary}
            </article>
          ) : status === 'ready' ? (
            <p className="text-sm text-muted-foreground">
              No summary yet. The AI may have failed to extract one. Try processing again.
            </p>
          ) : (
            <SummarySkeleton />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ListChecks className="h-4 w-4" aria-hidden="true" />
            Action items
            <span className="text-xs font-normal text-muted-foreground">
              ({actionItems.length})
            </span>
          </CardTitle>
          <CardDescription>
            Toggle the checkbox to mark an item done. Convert it to a task to track it from the
            tasks board.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {actionItems.length === 0 ? (
            status === 'ready' ? (
              <p className="text-sm text-muted-foreground">
                No action items found in this meeting.
              </p>
            ) : (
              <ActionItemsSkeleton />
            )
          ) : (
            <ul className="space-y-2">
              {actionItems.map((item) => (
                <ActionItemRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Transcript</CardTitle>
            <CardDescription>
              {transcript.length === 0
                ? 'Transcript not yet available.'
                : `${transcript.length} segment${transcript.length === 1 ? '' : 's'}`}
            </CardDescription>
          </div>
          {transcript.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setTranscriptOpen((v) => !v)}
              aria-expanded={transcriptOpen}
            >
              {transcriptOpen ? (
                <>
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  Hide
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  Show
                </>
              )}
            </Button>
          ) : null}
        </CardHeader>
        {transcriptOpen ? (
          <CardContent>
            <Separator className="mb-4" />
            <ol className="space-y-3">
              {transcript.map((segment) => (
                <li key={segment.id} className="text-sm leading-relaxed">
                  <span className="font-medium text-foreground">
                    {segment.speaker ?? 'Speaker'}:
                  </span>{' '}
                  <span className="text-muted-foreground">{segment.text}</span>
                </li>
              ))}
            </ol>
          </CardContent>
        ) : null}
      </Card>
    </div>
  );
}

function SummarySkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}

function ActionItemsSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

function ActionItemRow({ item }: { item: ActionItemDTO }) {
  const [done, setDone] = useState(item.status === 'done');
  const [linked, setLinked] = useState(Boolean(item.linkedTaskId));
  const [pending, startTransition] = useTransition();

  const onToggle = (checked: boolean | 'indeterminate') => {
    const next = checked === true;
    setDone(next);
    startTransition(async () => {
      const result = await markActionItemDoneAction(item.id, next);
      if (result.error) {
        toast.error(result.error);
        setDone((current) => !current);
      }
    });
  };

  const onConvert = () => {
    startTransition(async () => {
      const result = await linkActionItemToTaskAction(item.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setLinked(true);
      toast.success('Converted to a task. Open the Tasks page once FEAT-005 ships.');
    });
  };

  return (
    <li
      className={`flex items-start justify-between gap-3 rounded-md border p-3 ${
        done ? 'bg-muted/40' : ''
      }`}
    >
      <div className="flex flex-1 items-start gap-3">
        <Checkbox
          id={`done-${item.id}`}
          checked={done}
          onCheckedChange={onToggle}
          disabled={pending}
          aria-label={`Mark "${item.title}" as ${done ? 'open' : 'done'}`}
        />
        <div className="min-w-0 space-y-1">
          <label
            htmlFor={`done-${item.id}`}
            className={`block cursor-pointer text-sm font-medium ${
              done ? 'line-through text-muted-foreground' : ''
            }`}
          >
            {item.title}
          </label>
          {item.description ? (
            <p className="text-xs text-muted-foreground">{item.description}</p>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {linked ? (
          <Badge variant="outline" className="gap-1">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            Task created
          </Badge>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={onConvert}
            disabled={pending}
            aria-label={`Convert "${item.title}" to a task`}
          >
            {pending ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-3 w-3" aria-hidden="true" />
            )}
            Convert to task
          </Button>
        )}
      </div>
    </li>
  );
}
