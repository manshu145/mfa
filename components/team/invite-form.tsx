'use client';

import { useActionState, useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  inviteMemberAction,
  type TeamMutationState,
} from '@/app/(app)/team/_actions';

const INITIAL: TeamMutationState = {};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Inviting...' : 'Send invite'}
    </Button>
  );
}

export function InviteForm() {
  const [state, formAction] = useActionState(inviteMemberAction, INITIAL);
  const [lastUrl, setLastUrl] = useState<string | null>(null);

  useEffect(() => {
    if (state.error && !state.fieldErrors) toast.error(state.error);
    if (state.ok && state.inviteUrl) {
      setLastUrl(state.inviteUrl);
      toast.success('Invite created. Copy the link below.');
    }
  }, [state]);

  return (
    <form action={formAction} className="space-y-4 rounded-lg border bg-card p-5">
      <div className="space-y-2">
        <Label htmlFor="email">Teammate email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          aria-invalid={state.fieldErrors?.email ? true : undefined}
        />
        {state.fieldErrors?.email ? (
          <p className="text-xs text-destructive" role="alert">
            {state.fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="role">Role</Label>
        <select
          id="role"
          name="role"
          defaultValue="member"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
        >
          <option value="admin">Admin</option>
          <option value="member">Member</option>
          <option value="viewer">Viewer</option>
        </select>
      </div>

      <SubmitButton />

      {lastUrl ? (
        <div className="rounded-md border border-dashed p-3 text-xs">
          <p className="mb-1 font-medium">Invite link</p>
          <code className="block break-all rounded bg-muted px-2 py-1">{lastUrl}</code>
          <p className="mt-2 text-muted-foreground">
            Send this to your teammate. Links expire in 7 days.
          </p>
        </div>
      ) : null}
    </form>
  );
}
