'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { Loader2, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

import {
  createKnowledgeDocumentAction,
  type CreateKnowledgeDocumentState,
} from '@/app/(app)/knowledge/_actions';

const initialState: CreateKnowledgeDocumentState = {};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="w-full sm:w-auto">
      {pending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Indexing
        </>
      ) : (
        <>
          <UploadCloud className="h-4 w-4" aria-hidden="true" />
          Add to knowledge base
        </>
      )}
    </Button>
  );
}

export function UploadForm() {
  const [state, formAction] = useActionState(
    createKnowledgeDocumentAction,
    initialState,
  );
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
          placeholder="Engineering onboarding"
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
        <Label htmlFor="file">File (.txt or .md)</Label>
        <Input
          id="file"
          name="file"
          type="file"
          accept=".txt,.md,.markdown,text/plain,text/markdown"
          aria-invalid={state.fieldErrors?.file ? true : undefined}
          aria-describedby={state.fieldErrors?.file ? 'file-error' : 'file-hint'}
        />
        {state.fieldErrors?.file ? (
          <p id="file-error" className="text-sm text-destructive">
            {state.fieldErrors.file}
          </p>
        ) : (
          <p id="file-hint" className="text-xs text-muted-foreground">
            Plain text or markdown up to 2 MB. PDFs are not supported on this
            build: open the PDF, copy its text, and paste it below instead.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="text">Or paste text</Label>
        <Textarea
          id="text"
          name="text"
          rows={10}
          maxLength={500_000}
          placeholder="Paste runbooks, design docs, customer notes, anything text. Memora will chunk, embed, and make it searchable in seconds."
          aria-invalid={state.fieldErrors?.text ? true : undefined}
          aria-describedby={state.fieldErrors?.text ? 'text-error' : undefined}
        />
        {state.fieldErrors?.text ? (
          <p id="text-error" className="text-sm text-destructive">
            {state.fieldErrors.text}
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
