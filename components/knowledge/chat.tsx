'use client';

import { useCallback, useMemo, useState } from 'react';
import { useChat } from 'ai/react';
import { Loader2, MessageSquare, Send, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface KnowledgeChatProps {
  /** Optional document scope: when set the API filters retrieval to this id. */
  documentId?: string;
  /** Card title override. */
  heading?: string;
  /** Card description override. */
  description?: string;
}

interface CitationLink {
  n: number;
  id: string;
  documentId: string;
}

/**
 * Streaming chat UI. Uses `useChat` from the Vercel AI SDK to talk to
 * `/api/ai/chat`. Citation chips parsed from `[N]` markers scroll to the
 * source chunk when clicked (anchored by `id="chunk-<id>"` rendered on the
 * document detail page).
 *
 * The citation header (`X-Memora-Citations`) is read from the response by
 * passing a per-instance `fetch` to `useChat`. We deliberately do not
 * monkey-patch `window.fetch`: that broke under React strict-mode double
 * mount and stacked overrides when multiple chat instances rendered on
 * the same page.
 */
export function KnowledgeChat({
  documentId,
  heading = 'Ask your second brain',
  description = 'Ask anything indexed in your knowledge base. Memora cites every claim.',
}: KnowledgeChatProps) {
  // Pulled from the `X-Memora-Citations` response header. We refresh after
  // each turn so the [N] markers always map to the most recent retrieval.
  const [citations, setCitations] = useState<CitationLink[]>([]);

  // useChat's `fetch` option scopes the interception to this hook only.
  // We forward to the global fetch and read the header off the response.
  const scopedFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(input, init);
      try {
        const header = response.headers.get('X-Memora-Citations');
        if (header) {
          const parsed = JSON.parse(header) as CitationLink[];
          setCitations(parsed);
        }
      } catch {
        // Ignore citation parse errors; the chat itself still streams.
      }
      return response;
    },
    [],
  );

  const { messages, input, handleInputChange, handleSubmit, isLoading, error } = useChat({
    api: '/api/ai/chat',
    body: documentId ? { documentId } : undefined,
    fetch: scopedFetch,
  });

  const renderedMessages = useMemo(
    () =>
      messages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: parseCitations(m.content),
      })),
    [messages],
  );

  const onCitationClick = (n: number) => {
    const target = citations.find((c) => c.n === n);
    if (!target) return;
    const el = document.getElementById(`chunk-${target.id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-primary');
      setTimeout(() => el.classList.remove('ring-2', 'ring-primary'), 2_000);
    }
  };

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          {heading}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <div
          className="flex-1 space-y-3 overflow-y-auto rounded-md border bg-muted/20 p-3"
          aria-live="polite"
        >
          {renderedMessages.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              Try: &quot;What were the action items from last week&apos;s meeting?&quot;
            </p>
          ) : (
            renderedMessages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  'flex flex-col gap-1 rounded-md border p-3 text-sm',
                  m.role === 'user'
                    ? 'self-end bg-primary/10 text-foreground'
                    : 'bg-card',
                )}
              >
                <span className="text-xs font-semibold uppercase text-muted-foreground">
                  {m.role === 'user' ? 'You' : 'Memora'}
                </span>
                <div className="whitespace-pre-wrap leading-relaxed">
                  {m.parts.map((part, i) =>
                    part.kind === 'text' ? (
                      <span key={i}>{part.text}</span>
                    ) : (
                      <button
                        key={i}
                        type="button"
                        onClick={() => onCitationClick(part.n)}
                        className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/15 px-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/25"
                        aria-label={`Citation ${part.n}`}
                      >
                        {part.n}
                      </button>
                    ),
                  )}
                </div>
              </div>
            ))
          )}
          {isLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Thinking
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error.message}
            </p>
          ) : null}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <Input
            value={input}
            onChange={handleInputChange}
            placeholder="Ask a question"
            aria-label="Ask a question"
            disabled={isLoading}
          />
          <Button type="submit" disabled={isLoading || input.trim().length === 0}>
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="sr-only">Send</span>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

type Part = { kind: 'text'; text: string } | { kind: 'cite'; n: number };

function parseCitations(text: string): Part[] {
  if (!text) return [{ kind: 'text', text: '' }];
  const parts: Part[] = [];
  const re = /\[(\d{1,2})\]/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      parts.push({ kind: 'text', text: text.slice(last, match.index) });
    }
    parts.push({ kind: 'cite', n: Number(match[1]) });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    parts.push({ kind: 'text', text: text.slice(last) });
  }
  return parts.length > 0 ? parts : [{ kind: 'text', text }];
}
