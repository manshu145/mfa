import Link from 'next/link';
import {
  ArrowRight,
  CheckSquare,
  FolderKanban,
  Mic,
  Sparkles,
  Users,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DailySummaryCard } from '@/components/dashboard/daily-summary-card';
import { getDailySummary } from '@/src/db/queries/daily-summaries';
import { getProfile } from '@/src/db/queries/profiles';
import { formatLocalDate } from '@/src/lib/insights/daily';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

const FEATURE_CARDS = [
  {
    title: 'Meetings',
    description: 'Upload your first meeting to get a transcript, summary, and action items.',
    href: '/meetings',
    icon: Mic,
  },
  {
    title: 'Knowledge',
    description: 'Add a doc or paste notes to start building your team knowledge base.',
    href: '/knowledge',
    icon: Sparkles,
  },
  {
    title: 'Tasks',
    description: 'Create your first task and let Memora score what to focus on.',
    href: '/tasks',
    icon: CheckSquare,
  },
  {
    title: 'Projects',
    description: 'Group tasks under a project to track delivery against goals.',
    href: '/projects',
    icon: FolderKanban,
  },
  {
    title: 'Team',
    description: 'Invite teammates and assign owner, admin, member, or viewer roles.',
    href: '/team',
    icon: Users,
  },
];

const CHECKLIST = [
  { label: 'Create your first meeting', href: '/meetings' },
  { label: 'Add a knowledge document', href: '/knowledge' },
  { label: 'Create your first task', href: '/tasks' },
  { label: 'Invite a teammate', href: '/team' },
];

export default async function DashboardPage() {
  const user = await requireSessionUser();
  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }

  let date = formatLocalDate(new Date(), 'UTC');
  let summary: { summary: string | null; highlights: { type: string; text: string }[] } = {
    summary: null,
    highlights: [],
  };
  if (orgId) {
    try {
      const profile = await getProfile(user.id);
      date = formatLocalDate(new Date(), profile?.timezone ?? 'UTC');
      const row = await getDailySummary(orgId, user.id, date);
      if (row) {
        summary = {
          summary: row.summary,
          highlights: Array.isArray(row.highlights)
            ? (row.highlights as { type: string; text: string }[])
            : [],
        };
      }
    } catch {
      // best-effort; surface UI without summary
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Welcome to Memora</h1>
        <p className="text-muted-foreground">
          Your second brain at a glance. Pick up where you left off, or generate today&apos;s
          summary.
        </p>
      </header>

      <DailySummaryCard
        date={date}
        summary={summary.summary}
        highlights={summary.highlights}
      />

      <section aria-labelledby="getting-started">
        <Card>
          <CardHeader>
            <CardTitle id="getting-started" className="text-lg">
              Getting started
            </CardTitle>
            <CardDescription>Four quick steps to make Memora useful.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {CHECKLIST.map(({ label, href }) => (
                <li
                  key={href + label}
                  className="flex items-center justify-between rounded-md border p-3"
                >
                  <span className="text-sm font-medium">{label}</span>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={href}>
                      Start
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="features">
        <h2 id="features" className="mb-4 text-xl font-semibold">
          Explore the features
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURE_CARDS.map(({ title, description, href, icon: Icon }) => (
            <Card key={title}>
              <CardHeader>
                <div className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <CardTitle>{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant="outline" size="sm">
                  <Link href={href}>
                    Open
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
