import Link from 'next/link';
import {
  ArrowRight,
  CalendarDays,
  CheckSquare,
  FolderKanban,
  Mic,
  Sparkles,
  Users,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const FEATURES = [
  {
    title: 'AI Meeting Notetaker',
    description:
      'Upload audio. Memora transcribes, summarises, and extracts owner-tagged action items you can ship as tasks.',
    icon: Mic,
  },
  {
    title: 'Smart Knowledge Base',
    description:
      'Upload docs or paste notes. Ask questions and get cited answers grounded in your team’s knowledge.',
    icon: Sparkles,
  },
  {
    title: 'Daily Summary & Insights',
    description:
      'Every morning, a personal digest of yesterday’s meetings, completed work, and what needs your attention.',
    icon: CalendarDays,
  },
  {
    title: 'Tasks with AI Prioritisation',
    description:
      'Tasks, projects, and dependencies. Memora scores priority across deadlines, blockers, and goals.',
    icon: CheckSquare,
  },
  {
    title: 'Multi-user Collaboration',
    description:
      'Organisations with owner, admin, member, and viewer roles. Permissions enforced on every action.',
    icon: Users,
  },
];

export default function LandingPage() {
  return (
    <div className="relative">
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-primary/10 via-background to-background" />
        <div className="mx-auto flex max-w-4xl flex-col items-center px-4 py-24 text-center md:py-32">
          <div className="inline-flex items-center gap-2 rounded-full border bg-background/60 px-4 py-1 text-xs font-medium text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Your team’s second brain
          </div>
          <h1 className="mt-6 text-balance text-4xl font-bold tracking-tight md:text-6xl">
            Capture every meeting. Find every answer. Ship the work that matters.
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-lg text-muted-foreground">
            Memora is the AI-powered notetaker, knowledge base, and task system for small teams.
            One workspace where meetings turn into action items, documents become a searchable
            knowledge graph, and a daily summary keeps everyone aligned.
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <Button asChild size="lg">
              <Link href="/signup">
                Start free
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            Five features. One workspace.
          </h2>
          <p className="mt-3 text-muted-foreground">
            Built on Next.js 15, Supabase, Drizzle, and a three-provider AI fallback so it stays
            up when one model goes down.
          </p>
        </div>
        <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ title, description, icon: Icon }) => (
            <Card key={title} className="h-full">
              <CardHeader>
                <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <CardTitle>{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent>
                <FolderKanban className="hidden" aria-hidden="true" />
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-4 py-16">
        <Card className="bg-gradient-to-br from-primary/10 via-background to-background">
          <CardHeader className="text-center">
            <CardTitle className="text-3xl">Ready to remember everything?</CardTitle>
            <CardDescription className="mx-auto mt-2 max-w-xl text-base">
              Set up your workspace in under a minute. No credit card required.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-3">
            <Button asChild size="lg">
              <Link href="/signup">
                Create your workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
