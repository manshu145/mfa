import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  ClipboardCheck,
  MessageSquareText,
  Sparkles,
  Target,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireOnboardedUser } from "@/lib/auth";
import { getExam, type ExamId } from "@/lib/exams";

export const metadata = { title: "Dashboard" };

/**
 * Post-onboarding home. Real metrics and the live planner land in later steps.
 * For now we surface what we know about the user (exam, target year, daily
 * hours) and the next-step CTAs that exist in this build.
 */
export default async function DashboardPage() {
  const { user, profile } = await requireOnboardedUser();
  // examId is a non-null string at this point (set during onboarding), but
  // be defensive in case a row was migrated/edited manually.
  const exam = profile.examId ? getExam(profile.examId as ExamId) : null;
  const firstName = (profile.fullName ?? user.fullName ?? "").split(" ")[0] || "there";

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      {/* ── Welcome ─────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Badge variant="default" className="mb-3 gap-1.5">
            <Sparkles className="size-3" />
            Welcome
          </Badge>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Hi {firstName}, ready to push forward?
          </h1>
          <p className="mt-2 text-muted-foreground">
            Your AI mentor is set up. Pick where to start.
          </p>
        </div>
        {exam && (
          <Badge variant="secondary" className="text-sm">
            Preparing for {exam.shortName} {profile.targetYear}
          </Badge>
        )}
      </div>

      {/* ── Stat row ────────────────────────────────────────────── */}
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <Stat
          icon={<Target className="size-4" />}
          label="Target year"
          value={profile.targetYear?.toString() ?? "—"}
        />
        <Stat
          icon={<CalendarDays className="size-4" />}
          label="Daily hours"
          value={`${profile.dailyHours}h`}
        />
        <Stat
          icon={<ClipboardCheck className="size-4" />}
          label="Weak topics flagged"
          value={profile.weakTopicIds.length.toString()}
        />
      </div>

      {/* ── Next steps ─────────────────────────────────────────── */}
      <div className="mt-10">
        <h2 className="text-lg font-semibold">Get started</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          These features ship in the upcoming steps.
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <NextStepCard
            href="/planner"
            icon={<CalendarDays className="size-5" />}
            title="Generate your study plan"
            description="A daily schedule sized to your hours, weighted toward weak topics."
            cta="Open planner"
          />
          <NextStepCard
            href="/evaluator"
            icon={<ClipboardCheck className="size-5" />}
            title="Evaluate a descriptive answer"
            description="Paste a Mains-style answer; get a rubric breakdown and a model answer."
            cta="Try evaluator"
          />
          <NextStepCard
            href="/doubts"
            icon={<MessageSquareText className="size-5" />}
            title="Ask the doubt solver"
            description="Stuck? Ask anything from your syllabus. Exam-aware explanations."
            cta="Open chat"
          />
        </div>
      </div>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-4 p-5">
        <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary">
          {icon}
        </span>
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            {label}
          </p>
          <p className="text-xl font-semibold tracking-tight">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function NextStepCard({
  href,
  icon,
  title,
  description,
  cta,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  cta: string;
}) {
  return (
    <Card className="flex h-full flex-col transition-all hover:-translate-y-0.5 hover:shadow-md">
      <CardContent className="flex h-full flex-col p-6">
        <div className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary">
          {icon}
        </div>
        <h3 className="mt-5 font-semibold">{title}</h3>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        <div className="mt-auto pt-6">
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link href={href}>
              {cta}
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
