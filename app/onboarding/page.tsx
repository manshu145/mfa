import { redirect } from 'next/navigation';

import { OnboardingForm } from '@/components/onboarding/onboarding-form';
import { hasAnyMembership } from '@/src/db/queries/orgs';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const user = await requireSessionUser();

  let already = false;
  try {
    already = await hasAnyMembership(user.id);
  } catch {
    already = false;
  }
  if (already) {
    redirect('/dashboard');
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-10">
      <div className="space-y-2 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Welcome to Memora</h1>
        <p className="text-muted-foreground">
          Create your first workspace to start capturing meetings, knowledge, and tasks.
        </p>
      </div>
      <div className="mt-8">
        <OnboardingForm
          defaultName={user.email ? `${user.email.split('@')[0]}'s workspace` : 'My workspace'}
          defaultFullName={
            (user.user_metadata?.full_name as string | undefined) ??
            (user.user_metadata?.name as string | undefined) ??
            ''
          }
        />
      </div>
    </div>
  );
}
