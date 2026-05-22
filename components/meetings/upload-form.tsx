'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { Loader2, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

import { createMeetingAction, type CreateMeetingState } from '@/app/(app)/meetings/_actions';

const initialState: CreateMeetingState = {};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="w-full sm:w-auto">
      {pending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Creating
        </>
      ) : (
        <>
          <UploadCloud className="h-4 w-4" aria-hidden="true" />
          Create meeting
        </>
      )}
    </Button>
  );
}

export function UploadForm() {
  const [state, formAction] = useActionState(createMeetingAction, initialState);
  const lastErrorRef = useRef<string | null>(null);

  useEffect(() => {
    if (state.error && state.error !== lastErrorRef.current) {
      lastErrorRef.current = state.error;
      toast.error(state.error);
    }
  }, [state.error]);

  return (
    <form action={formAction} className="space-y-6" encType="multipart/form-data">
      <div className="space-y-2">
        <Label htmlFor="title">Title</Label>
        <Input
          id="title"
          name="title"
          required
          maxLength={200}
          placeholder="Q3 planning sync"
          aria-invalid={state.fieldErrors?.title ? true : undefined}
          aria-describedby={state.fieldErrors?.title ? 'title-error' : undefined}
        />
        {state.fieldErrors?.title ? (
          <p id="title-error" className="text-sm text-destructive">
            {state.fieldErrors.title}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="audio">Audio file (optional)</Label>
        <Input
          id="audio"
          name="audio"
          type="file"
          accept="audio/mpeg,audio/mp3,audio/mp4,audio/m4a,audio/x-m4a,audio/wav,audio/x-wav,audio/webm"
          aria-invalid={state.fieldErrors?.audio ? true : undefined}
          aria-describedby={state.fieldErrors?.audio ? 'audio-error' : 'audio-hint'}
        />
        {state.fieldErrors?.audio ? (
          <p id="audio-error" className="text-sm text-destructive">
            {state.fieldErrors.audio}
          </p>
        ) : (
          <p id="audio-hint" className="text-xs text-muted-foreground">
            mp3, m4a, wav, or webm up to 25 MB. Memora transcribes with Whisper.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="transcript">Or paste a transcript</Label>
        <Textarea
          id="transcript"
          name="transcript"
          rows={8}
          maxLength={200_000}
          placeholder="Paste a meeting transcript here if you already have one. Include speakers when possible."
          aria-invalid={state.fieldErrors?.transcript ? true : undefined}
          aria-describedby={state.fieldErrors?.transcript ? 'transcript-error' : undefined}
        />
        {state.fieldErrors?.transcript ? (
          <p id="transcript-error" className="text-sm text-destructive">
            {state.fieldErrors.transcript}
          </p>
        ) : null}
      </div>

      {state.error && !state.fieldErrors ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}

      <div className="flex justify-end">
        <SubmitButton />
      </div>
    </form>
  );
}
