import Link from "next/link";
import { GraduationCap } from "lucide-react";

import { UserMenu } from "@/components/app/user-menu";
import type { AuthUser } from "@/lib/auth";

/**
 * Minimal topbar used until the full sidebar shell lands in the next step.
 * Keeps brand on the left, user menu on the right.
 */
export function AppTopbar({ user }: { user: AuthUser }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/40 bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
          <span className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground">
            <GraduationCap className="size-3.5" />
          </span>
          <span>ExamForge</span>
        </Link>
        <UserMenu fullName={user.fullName} email={user.email} />
      </div>
    </header>
  );
}
