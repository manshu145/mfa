'use client';

import { useActionState, useEffect } from 'react';
import { useFormStatus } from 'react-dom';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createWorkspaceAction, type OnboardingState } from '@/app/onboarding/_actions';

const INITIAL: OnboardingState = {};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Creating...' : 'Create workspace'}
    </Button>
  );
}

export function OnboardingForm({
  defaultName,
  defaultFullName,
}: {
  defaultName: string;
  defaultFullName: string;
}) {
  const [state, formAction] = useActionState(createWorkspaceAction, INITIAL);

  useEffect(() => {
    if (state.error && !state.fieldErrors) toast.error(state.error);
  }, [state]);

  let resolvedTz = 'UTC';
  try {
    resolvedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    resolvedTz = 'UTC';
  }

  return (
    <form action={formAction} className="space-y-5 rounded-lg border bg-card p-6">
      <div className="space-y-2">
        <Label htmlFor="name">Workspace name</Label>
        <Input
          id="name"
          name="name"
          required
          minLength={2}
          maxLength={80}
          defaultValue={defaultName}
          aria-invalid={state.fieldErrors?.name ? true : undefined}
        />
        {state.fieldErrors?.name ? (
          <p className="text-xs text-destructive" role="alert">
            {state.fieldErrors.name}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="fullName">Your name</Label>
        <Input
          id="fullName"
          name="fullName"
          maxLength={80}
          defaultValue={defaultFullName}
          placeholder="Optional"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="timezone">Timezone</Label>
        <Input id="timezone" name="timezone" defaultValue={resolvedTz} />
        <p className="text-xs text-muted-foreground">
          Used to schedule your daily summary at the right local time.
        </p>
      </div>

      <SubmitButton />
    </form>
  );
}
