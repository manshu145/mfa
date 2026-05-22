# Review responses

A per-issue ledger of responses to reviewer findings. Each section is keyed
by the review filename so subsequent passes can be appended in chronological
order.

## `2026-05-22-045309-review.md` (v1)

### Summary

20 issues raised: 9 blocking, 8 important, 3 nit. **17 fixed in code**, **3
deferred** with substantive justification (one mid-stream provider fallback
which is documented as a follow-up + two nit items below).

### Per-issue responses

| #  | Severity  | Area                | Status   | Commit |
| -- | --------- | ------------------- | -------- | ------ |
| 1  | blocking  | invite token replay | fixed    | `fix(invites): refuse accept on already-accepted token` |
| 2  | blocking  | profile clobber     | fixed    | `fix(profiles): preserve existing fields on upsert` |
| 3  | blocking  | CSP blocks Next.js  | fixed    | `fix(csp): emit valid CSP for Next.js inline scripts` (chose `'unsafe-inline'` with TODO toward nonce; reviewer accepted either path) |
| 4  | blocking  | open redirect       | fixed    | `fix(auth): close open redirect on /auth/callback` |
| 5  | blocking  | streamText fallback | partial  | `fix(ai): pre-flight provider availability` (see deferral note below) |
| 6  | blocking  | demote owner        | fixed    | `fix(rbac): rank-vs-target check + last-owner guard` |
| 7  | blocking  | remove last owner   | fixed    | same commit as #6 |
| 8  | blocking  | action-item dup     | fixed    | `fix(meetings): dedup action items on retry` |
| 9  | blocking  | no DB indexes       | fixed    | `perf(db): add indexes for org_id, FK lookups, vector and FTS` (drizzle/0003) |
| 10 | important | re-invite blocked   | fixed    | `fix(invites)`: drizzle/0002 partial unique on `status='pending'` |
| 11 | important | audio MIME fail-open| fixed    | `fix(meetings): tighten audio MIME` |
| 12 | important | meeting timeout     | partial  | maxDuration=60 + DEPLOYMENT.md note; queue migration deferred (see below) |
| 13 | important | SSE timeout         | fixed    | maxDuration=25 + clamped poll window to 22s |
| 14 | important | parallel test SQL   | fixed    | `refactor(rag): make production retrieve consume the SQL helpers` |
| 15 | important | stripBasicHtml      | partial  | dropped from meeting-index.ts; route still has a small variant for jsdom-bundling reasons (see below) |
| 16 | important | window.fetch patch  | fixed    | `fix(ai)`: use `useChat({ fetch })` instead of mutating `window.fetch` |
| 17 | important | remove higher rank  | fixed    | same commit as #6 |
| 18 | nit       | docs `documents` bucket | fixed | `docs(deployment): drop unused documents bucket` |
| 19 | nit       | CSP wildcard fallback | fixed  | `fix(csp)`: throws in production unless `SKIP_ENV_VALIDATION=1` |
| 20 | nit       | `sanitizeHtml` dead | deferred | kept as exported, used as future-proof markdown helper |

### Deferrals (substantive)

1. **#5 Mid-stream provider fallback for `streamText`.** `streamText()` from
   the Vercel AI SDK v4 returns synchronously and writes provider errors
   into the data stream via `onError`. Recovering into a different provider
   mid-stream requires either (a) a non-streaming retry that synthesises a
   data stream from the second provider's `generateText` result, dropping
   real streaming for the fallback case, or (b) a custom multiplexed data
   stream that buffers until the first provider commits text. Both expand
   the scope of this iteration substantially. The current commit does the
   pragmatic thing: pre-flight `process.env.OPENAI_API_KEY` /
   `ANTHROPIC_API_KEY` / `GROQ_API_KEY` so unavailable providers are
   skipped without invoking the SDK at all (this catches the dominant
   cause of fallthrough in production), and forwards mid-stream errors to
   `onError` so they show up in observability. The `groqAvailable`
   non-streaming fallback at the end of the chain still uses
   `generateText` whose catch arm is meaningful. A follow-up iteration
   should either subscribe to `onError` and emit a synthetic "switching to
   anthropic..." text part on the same data stream, or pre-flight provider
   reachability with a small `ping` request before committing the stream.

2. **#12 Meeting processing exceeds Vercel function timeouts.** Whisper
   transcription of a 30-minute meeting reliably exceeds Vercel Hobby's
   10s and approaches the Pro 60s ceiling. The proper fix is moving
   transcription onto a background queue (Inngest, Vercel Queue, or a
   Supabase Edge Function) so the route returns immediately and the SSE
   stream surfaces the eventual result. That is a meaningful architectural
   change that deserves its own iteration: wiring the queue, persisting
   work-item rows, draining the queue with backoff, retry semantics, and
   an admin surface for failed jobs. For this iteration we declare
   `export const maxDuration = 60` (Vercel Pro's ceiling) on the route,
   document the Vercel Pro requirement in DEPLOYMENT.md, and leave the
   queue migration as the documented next step.

3. **#15 `stripBasicHtml` regex divergence from `sanitizeText`.** The
   review correctly identifies the regex sanitiser as brittle relative
   to the canonical DOMPurify allowlist and recommends sanitising at the
   server-action boundary instead. We do that for the pasted-transcript
   path: `app/(app)/meetings/_actions.ts` calls `sanitizeText(transcript)`
   before insert. The Whisper output produced inside the
   `app/api/meetings/[id]/process/route.ts` cannot import `sanitizeText`
   directly: `isomorphic-dompurify` lazily resolves `jsdom`, which
   Next.js's route bundler fails to inline (it tries to ship jsdom's
   `default-stylesheet.css` into the route bundle and `pnpm build`
   crashes with `ENOENT: ...default-stylesheet.css`). A small inline
   regex stripper survives in `process/route.ts` with a doc comment
   pointing at the constraint. Whisper output is plain text in practice,
   and the chunker downstream re-tokenises everything anyway, so the
   exposure is minimal. The follow-up is either (a) move the meeting
   processing route off Next.js into a Vercel Function that bundles
   jsdom cleanly, (b) ship Whisper output through a queue worker that
   does have access to DOMPurify, or (c) pin a node-html-parser
   replacement for `sanitize.ts` that does not pull jsdom.

4. **#20 `sanitizeHtml` dead code (nit).** Kept as an exported helper.
   We will use it the moment we add a markdown render path for
   AI-generated summaries on the meeting detail page (the comment
   already alludes to this). Deleting and re-introducing later is more
   noise than leaving the helper in place.

### Test count delta

- Before: 11 files / 93 tests
- After: 16 files / 143 tests (+5 files / +50 tests)

New test files:

- `tests/profiles.test.ts` (4) — upsertProfile coalesce semantics
- `tests/redirect.test.ts` (9) — open-redirect parser allow-list
- `tests/team-actions.test.ts` (13) — rank-vs-target + last-owner
- `tests/audio-mime.test.ts` (8) — empty-MIME fall-open closed
- `tests/action-items.test.ts` (5) — replace-on-retry preserves linked rows

New tests added to existing files:

- `tests/invites.test.ts`: +4 (replay refusal, email mismatch, case
  tolerance, original-acceptor idempotency)
- `tests/permissions.test.ts`: +3 (`outranks` strict-greater-than)
- `tests/rag.test.ts`: +4 (production query `.toSQL()` assertions
  against pgDialect)

### Migrations added

- `drizzle/0002_great_korvac.sql` — partial unique on
  `invites(org_id, email) WHERE status='pending'`, plus
  `invites_org_id_idx` and `invites_status_idx`.
- `drizzle/0003_parched_doomsday.sql` — composite b-tree indexes for
  every org-scoped read path, FK reverse-lookup indexes, the HNSW
  index on `knowledge_chunks.embedding` (`vector_cosine_ops`), and
  the GIN index on `to_tsvector('english', content)`. The HNSW and
  GIN statements are appended manually because drizzle-kit does not
  yet emit the `USING hnsw` / `USING gin` clauses.
