# Memora self code reviews

Per the project plan, every major feature ships with a candid self-review of
its own diff. The goal is to surface bugs and rough edges while the context
is still fresh, before they leak into later features. Each section follows
the same five-subsection layout: bugs, edge cases, security, UX, and
follow-ups.

## FEAT-003 Meeting Notetaker + Action Items (review)

Scope of this review: `src/db/queries/meetings.ts`, the route group
`app/(app)/meetings/*`, the API routes `app/api/meetings/[id]/process` and
`app/api/meetings/[id]/stream`, the client components under
`components/meetings/*`, the AI helper `src/lib/ai/meeting-extract.ts`, the
auth helper `src/lib/auth/active-org.ts`, and the tests in
`tests/meetings.test.ts`.

### Bugs (potential)

- `app/api/meetings/[id]/process/route.ts` lines 73 to 89 only kick the
  meeting into `transcribing` when `audioUrl` is present and there are no
  segments. If the meeting was created with a pasted transcript and the
  user re-triggers the route, the status is stamped `summarizing` even when
  it was already `ready`, which can briefly demote the UI badge.
- `components/meetings/meeting-detail.tsx` lines 79 to 96 fire the POST to
  `/api/meetings/[id]/process` from a `useEffect` with `kickedOff` as a
  state guard. React Strict Mode runs effects twice in dev; the guard
  catches the second invocation but the first POST might still race with
  the SSE subscription started on the next effect.
- `app/(app)/meetings/_actions.ts` lines 168 to 182 swallow transcript
  insert errors. If the transcript table write fails, the meeting stays in
  `pending` with no segments and no surfaced error, so the user has no
  signal that anything went wrong.
- `src/db/queries/meetings.ts` `addTranscriptSegments` (lines 110 to 142)
  does an org-scoped existence check then a separate insert. Between the
  two statements a different request could delete the parent meeting,
  leaving a transient FK error. We should run the check + insert in a
  single `INSERT ... SELECT` or wrap them in a transaction.
- `app/api/meetings/[id]/stream/route.ts` lines 90 to 113 enqueues into
  the `ReadableStream` controller after the consumer cancelled. We do read
  `closed` before each enqueue, but `setTimeout` between checks means a
  cancel can land mid-poll and the next `controller.enqueue` will throw.

### Edge cases

- `components/meetings/upload-form.tsx` accepts a transcript up to 200,000
  chars but the prompt builder in `src/lib/ai/meeting-extract.ts` does not
  truncate; pasting a 200 KB transcript will likely blow past the model
  context window and surface as an opaque provider error.
- `src/db/queries/meetings.ts` `listMeetings` (lines 60 to 86) clamps page
  size between 1 and 100 but lets `page` go arbitrarily high, so a request
  with `page=1e9` issues a `LIMIT/OFFSET` query Postgres still has to plan.
- `app/(app)/meetings/_actions.ts` `tryUploadAudio` falls back silently
  when Supabase Storage is misconfigured. The user sees their meeting
  created with no audio attached and no UI hint that the upload failed.
- `app/(app)/meetings/[id]/page.tsx` calls `notFound()` when the row is
  missing but does not distinguish "wrong org" from "deleted"; both render
  the generic 404, which is by design for tenant isolation but makes
  debugging harder for operators.
- `app/api/meetings/[id]/stream/route.ts` enforces a 90 second
  `MAX_DURATION_MS` cap. A meeting with a very long transcript can take
  longer than that to summarise, in which case the stream closes before
  the terminal status arrives and the client falls back to a single
  `router.refresh` rather than continuing to poll.

### Security considerations

- Every query in `src/db/queries/meetings.ts` filters by `orgId` in the
  WHERE clause, but `addTranscriptSegments` and `addActionItems` rely on
  the caller to pass the org. A future refactor that infers org from the
  meeting row could regress tenant isolation; we should add a Drizzle
  policy or a unit test that asserts the WHERE clause shape.
- `app/(app)/meetings/_actions.ts` lines 124 to 129 sanitise the title
  with `sanitizeText` but the transcript pass-through at lines 175 to 182
  does the same and then inserts to the DB. If anything downstream (e.g.
  a future Markdown renderer in the detail page) drops the sanitiser, the
  pasted text becomes a stored XSS sink. We should treat sanitization as a
  render-time concern, not a write-time one.
- `app/api/meetings/[id]/stream/route.ts` requires only the `viewer` role
  to subscribe. That is correct for read-only status, but the SSE payload
  now includes the `summary` text. If the summary contains sensitive
  content, viewers gain visibility before any UI gating could intervene.
- The signed audio URL stored on the meeting row (see
  `app/(app)/meetings/_actions.ts` line 87) is valid for 24 hours. If the
  meeting changes hands within that window the URL keeps working until it
  expires; we should rotate or scope the URL on permission changes.
- `app/api/meetings/[id]/process/route.ts` writes raw error messages to
  `audit_log.metadata` (line 41). Provider errors sometimes embed prompt
  fragments; logging those is fine for an operator but means PII can leak
  into the audit log without a redaction pass.

### UX issues

- `components/meetings/meeting-detail.tsx` shows skeletons for the summary
  and action items while `status !== 'ready'`, but if the AI fails the
  page sits on the skeletons until the SSE `done` event fires. We should
  surface a retry button as soon as we receive a `failed` status.
- `components/meetings/upload-form.tsx` shows server-side errors via
  `toast.error` and inline `aria-describedby`. The toast is duplicated
  with the inline message, which is noisy; we should pick one channel per
  error type.
- `app/(app)/meetings/page.tsx` lines 80 to 95 renders a single empty
  state for "no org" vs "lookup failed" vs "no meetings yet". The first
  two cases can be hard to distinguish for self-serve users; we should
  link to a "Why am I seeing this?" doc.
- `components/meetings/meeting-detail.tsx` "Convert to task" toast text
  references FEAT-005 explicitly. End users have no idea what FEAT-005 is
  and this string should be replaced before launch.
- The transcript section in `components/meetings/meeting-detail.tsx` is
  collapsed by default, but there is no in-page jump for long transcripts.
  For multi-hour meetings we should add a virtualised list or speaker
  filter.

### Improvements / follow-ups

- Replace the polling-based SSE in `app/api/meetings/[id]/stream/route.ts`
  with a real Supabase Realtime subscription on a `meeting:{id}` channel
  once the deployment env can connect to Supabase.
- Move the prompt + Zod schema in `src/lib/ai/meeting-extract.ts` to
  `generateObject` from the Vercel AI SDK so the LLM itself emits a typed
  object and we delete the manual `stripFences` + `JSON.parse` path.
- Add a worker queue (e.g. Trigger.dev or a Supabase Edge Function) so
  transcription + summarisation in
  `app/api/meetings/[id]/process/route.ts` is durable across cold starts;
  today the work runs inside the request lifecycle and a 504 leaves the
  meeting stuck in `transcribing`.
- Surface the audit log entries written by
  `app/api/meetings/[id]/process/route.ts` in an admin view so operators
  can see why a meeting failed without dropping into the database.
- Extend `tests/meetings.test.ts` with a contract test that asserts every
  exported function in `src/db/queries/meetings.ts` includes `orgId` in
  its generated SQL (use `db.toSQL()`); right now the FEAT-003 verifier
  greps the source which is a weaker guarantee than executing the query.
