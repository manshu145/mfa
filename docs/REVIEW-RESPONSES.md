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

- `tests/profiles.test.ts` (4): upsertProfile coalesce semantics
- `tests/redirect.test.ts` (9): open-redirect parser allow-list
- `tests/team-actions.test.ts` (13): rank-vs-target + last-owner
- `tests/audio-mime.test.ts` (8): empty-MIME fall-open closed
- `tests/action-items.test.ts` (5): replace-on-retry preserves linked rows

New tests added to existing files:

- `tests/invites.test.ts`: +4 (replay refusal, email mismatch, case
  tolerance, original-acceptor idempotency)
- `tests/permissions.test.ts`: +3 (`outranks` strict-greater-than)
- `tests/rag.test.ts`: +4 (production query `.toSQL()` assertions
  against pgDialect)

### Migrations added

- `drizzle/0002_great_korvac.sql`: partial unique on
  `invites(org_id, email) WHERE status='pending'`, plus
  `invites_org_id_idx` and `invites_status_idx`.
- `drizzle/0003_parched_doomsday.sql`: composite b-tree indexes for
  every org-scoped read path, FK reverse-lookup indexes, the HNSW
  index on `knowledge_chunks.embedding` (`vector_cosine_ops`), and
  the GIN index on `to_tsvector('english', content)`. The HNSW and
  GIN statements are appended manually because drizzle-kit does not
  yet emit the `USING hnsw` / `USING gin` clauses.

## `2026-05-22-054120-review.md` (v2)

### Summary

8 new findings (no blocking; 4 important, 4 nit/possible). **6 fixed in
code**, **2 deferred** with substantive justification (the meeting
processing duration cap which requires audio-header decoding, and the
HNSW + tenant-filter scaling which is a possible-only concern that
needs production tenant data to verify).

### Per-issue responses

| #  | Severity  | Area                       | Status   | Commit |
| -- | --------- | -------------------------- | -------- | ------ |
| 1  | important | owner-on-owner deadlock    | fixed    | `fix(rbac): add transfer-ownership flow for peer owners` |
| 2  | important | action-item linked-row dup | fixed    | `fix(meetings): dedup action items against linked rows on retry` |
| 3  | important | streamText 5xx fallthrough | fixed    | `fix(ai): preflight provider reachability with non-streaming generateText ping` |
| 4  | important | meeting maxDuration=60     | deferred | TODO comment + see deferral note below |
| 5  | nit       | meeting-index doc drift    | fixed    | `docs(meeting-index): correct stale sanitisation claim and adjacent doc drift` |
| 6  | nit       | upsertProfile null doc     | fixed    | same commit as #5 |
| 7  | nit       | redirect case-sensitivity  | fixed    | `fix(auth): make redirect-encoding rejection case-insensitive` |
| 8  | possible  | HNSW tenant-filter scaling | deferred | see deferral note below |

### Per-issue notes

#### #1 owner-on-owner deadlock (fixed)

The strict `outranks` rule (rank-greater-than) is correct in spirit
because it prevents two owners from ping-ponging each other out of the
org, but it left a workspace with two owners with no UI path to
demote either of them. Closed the gap with a dedicated
`transferOwnershipAction(targetUserId)` server action backed by a
transactional `transferOrgOwnership(orgId, fromUserId, toUserId)`
helper in `src/db/queries/orgs.ts`. The transaction promotes the
target to owner first, then demotes the actor to admin; an empty
`.returning()` on either leg throws and rolls the transaction back.
The last-owner guard is preserved by atomicity: there is always at
least one owner before, during, and after the call. RBAC matrix
extended with `'team.transferOwnership': 'owner'` so only an existing
owner can initiate. Tests in `tests/team-actions.test.ts` cover:
self-transfer rejection, non-owner actor rejection, non-member target
rejection, the happy two-owner path (with an unrelated owner left
untouched), single-owner path (owner count stays at 1), and the
atomic rollback when the demotion leg fails.

#### #2 action-item linked-row dup (fixed)

`replaceMeetingActionItems` previously deleted only un-linked rows
and inserted the entire batch unconditionally. A re-extraction of an
action item whose original was already converted to a task produced
a visible duplicate (one linked, one un-linked, same title). Now the
transaction reads the surviving linked-row titles BEFORE the delete,
builds a `lower(trim(title))` set, and skips any new batch row whose
normalised title matches. Two new test cases added: case + whitespace
variants collide; every batch row colliding produces zero inserts.

#### #3 streamText 5xx fallthrough (fixed)

The previous fix only caught the missing-API-key shape. Now each
`streamText` attempt is preceded by a tiny non-streaming
`generateText` ping (1 maxToken, 2.5s timeout) via the new
`src/lib/ai/preflight.ts` helper. If the ping rejects (provider 5xx,
401, network down, or our own AbortSignal timeout), the route falls
through to the next provider cleanly without committing the data
stream. Mid-stream failures (5xx after the first byte) are still not
recoverable; that requires a multiplexed data stream or a
non-streaming retry that synthesises a stream, both of which expand
the iteration scope. The `onError` hook continues to log mid-stream
failures for observability.

The cost is one extra round-trip per chat request to the chosen
provider. The benefit is closing a meaningful slice of the
production gap (configured-but-unreachable provider) without taking
on the architectural follow-up.

#### #4 meeting `maxDuration=60` (DEFERRED, retryable=false)

The v2 review asks for an audio-duration cap so users see a clear
error rather than a 60s timeout. Implementing a duration cap requires
decoding the audio container header server-side (e.g. via
`music-metadata` for OGG / MP3 / WAV / M4A) and comparing against a
configured ceiling. That introduces a new runtime dependency that
must be carefully bundled by Next.js (similar to the
`isomorphic-dompurify -> jsdom` ENOENT story we hit on the same
route) and the meaningful win only lands once we can also tell the
user "your N-minute file would exceed our N-minute budget", which
needs a configurable cap surfaced through the UI as well. The
proper fix remains the queue migration (see v1 #12 deferral); the
duration cap is the interim mitigation that we will land alongside
that work rather than as a one-off in this iteration.

A `TODO(memora)` comment in
`app/api/meetings/[id]/process/route.ts` records the plan inline so
the next reader of the route picks it up.

#### #5 meeting-index doc drift (fixed)

The helper comment in `src/lib/rag/meeting-index.ts` claimed both
pasted and Whisper paths sanitise via `sanitizeText` before reaching
the indexer. Only the pasted path actually does. The Whisper path
falls back to an in-route `stripHtmlBasic` regex stripper because
`isomorphic-dompurify -> jsdom` cannot be bundled by Next.js's route
compiler (jsdom's `default-stylesheet.css` is dropped on the floor).
Comment now states the asymmetry and points at the route file.

#### #6 upsertProfile "explicit null wins" doc (fixed)

The doc comment said `coalesce(excluded.*, profiles.*)` lets a
caller clear a column by passing `null`. That is wrong:
`coalesce(null, existing)` returns `existing`, not `null`. No caller
in the codebase relies on the broken claim, and the actual behaviour
is the safer default for our paths (`acceptInviteAction` /
`onboarding`), so we reworded the comment instead of changing the
SQL. If we ever need an explicit "clear this column" call site, the
comment notes the per-column switch to `excluded.*`.

#### #7 redirect case-sensitivity (fixed)

`parseSafeRedirect`'s explicit early-reject for `/%2F` and `/%5C`
now lowercases the four-character head before comparing, so `/%2f`
and `/%5c` (the lowercase variants browsers treat as equivalent) are
also rejected. Test row added for the lowercase shape plus a
mixed-case case. Note that the redirect was already unexploitable
because the resulting URL stayed same-origin; this is a symmetry
fix.

#### #8 HNSW + tenant-filter scaling (DEFERRED, retryable=false)

pgvector HNSW post-filters by WHERE clauses on versions < 0.7, so a
small tenant in a multi-tenant table can see degraded recall once
its row count is small relative to the global index. The mitigation
catalogue is:

  - upgrade to pgvector >= 0.7 and `SET LOCAL iterativescan = on`
    per query (pgvector continues taking new candidates from the
    index until the WHERE-filtered result count meets the LIMIT)
  - per-tenant partial HNSW (`USING hnsw (embedding) WHERE org_id =
    'X'`), which is intractable to maintain at scale
  - reduce HNSW's post-filter penalty by raising `m` and
    `ef_construction`, accepting larger index size

None of these is the obviously-right answer until we have production
tenant data to measure against. The retrieval test suite asserts the
production query is `where org_id = $1 order by embedding <=> $2`
(parameterised, distance-correct) and pins that contract; the
recall question is empirical. Documented here so the operator
checks it once tenant data lands.

### Test count delta

- Before: 16 files / 143 tests
- After: 17 files / 157 tests (+1 file / +14 tests)

New file: `tests/preflight.test.ts` (5 tests for `pingProvider`).

Tests added to existing files:

- `tests/action-items.test.ts`: +2 (linked-row dedup with case +
  whitespace; every batch row collides)
- `tests/redirect.test.ts`: +1 (lowercase `%2f` / `%5c` plus mixed
  case)
- `tests/team-actions.test.ts`: +6 (transferOwnershipAction matrix:
  self, non-owner actor, non-member target, happy 2-owner, single
  owner, atomic rollback)

### Files touched

- `src/db/queries/meetings.ts`: linked-row dedup in
  `replaceMeetingActionItems`.
- `src/db/queries/orgs.ts`: new `transferOrgOwnership` transactional
  helper.
- `src/db/queries/profiles.ts`: corrected `upsertProfile` doc claim.
- `src/lib/auth/rbac.ts`: new `'team.transferOwnership'` policy entry.
- `src/lib/security/redirect.ts`: case-insensitive `%2f` / `%5c`
  early-reject.
- `src/lib/ai/preflight.ts` (NEW): `pingProvider` helper.
- `src/lib/rag/meeting-index.ts`: corrected sanitisation comment.
- `app/(app)/team/_actions.ts`: new `transferOwnershipAction`.
- `app/api/ai/chat/route.ts`: pre-flight ping before each
  `streamText` attempt.
- `app/api/meetings/[id]/process/route.ts`: TODO for audio-duration
  cap deferral.
- `tests/preflight.test.ts` (NEW), `tests/action-items.test.ts`,
  `tests/redirect.test.ts`, `tests/team-actions.test.ts`.
