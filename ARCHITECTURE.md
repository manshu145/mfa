# Memora Architecture

This document is the first artifact of the Memora build. It captures the product scope, the chosen tech stack, the folder layout, the data model, the auth and AI architecture, security posture, deployment plan, and the rationale behind the major decisions. Every later commit should be reviewable against this document.

Memora lives at the repo root. The previous unrelated project (MuslimMatchMaker) has been moved under `legacy/muslim-match-maker/` so Vercel can build straight from the root.

## 1. Product Summary

Memora is an AI-powered "second brain + meeting companion" SaaS. A small team installs Memora, connects it to their meetings and documents, and gets back structured outputs they can act on. The five core features are:

1. **AI Meeting Notetaker + Action Item Extractor.** Users upload or stream meeting audio. The audio is transcribed (Whisper), segmented per speaker, and summarised. Action items are extracted with owners, due dates, and confidence scores, ready to be turned into tasks.
2. **Smart Knowledge Base with RAG.** Users upload documents or paste notes. Content is chunked, embedded, and stored in Postgres with `pgvector`. A chat surface answers questions grounded in the org's own knowledge with citations back to the source chunks.
3. **Automatic Daily Summary and Insights.** A scheduled job rolls up the day's meetings, completed and overdue tasks, and notable knowledge-base activity into a personalised digest per user, and surfaces insights such as recurring blockers and unowned action items.
4. **Tasks and Project Management with AI Prioritisation.** Tasks belong to projects, can depend on other tasks, and get an AI-generated priority score that takes due dates, dependencies, and stated goals into account. Users can override anything the AI suggests.
5. **Multi-user Collaboration with Permissions.** Everything is scoped to an organisation. Members have one of four roles (owner, admin, member, viewer) and every server action enforces RBAC before touching the database.

## 2. Tech Stack and Rationale

| Concern | Choice | Why |
| --- | --- | --- |
| Framework | **Next.js 15 App Router** | React Server Components, Server Actions, and streaming let us keep AI calls on the server, stream tokens to the UI, and avoid a separate API tier. App Router route groups also map cleanly to `(marketing)`, `(auth)`, `(app)`. |
| Language | **TypeScript (strict)** | Strict mode catches the kind of nullability bugs that AI pipelines and SQL joins produce most often. |
| Styling | **Tailwind CSS v4 + shadcn/ui + Radix primitives** | Tailwind v4 ships a faster engine and CSS-first config. shadcn/ui gives us accessible, themable components we own (no runtime dependency), and Radix handles the focus and keyboard semantics underneath. |
| Database and Auth | **Supabase (Postgres + pgvector + Auth + Storage)** | One managed service for Postgres (with `pgvector` for RAG), Auth (JWT cookies, OAuth, magic links), and Storage (signed URLs for audio uploads). Cuts out three vendors. |
| ORM | **Drizzle ORM + drizzle-kit** | Type-safe SQL with explicit relations, generated migrations, and no runtime overhead. Plays well with the Supabase service role and with edge runtimes. |
| AI | **Vercel AI SDK with provider fallback (OpenAI primary, Anthropic fallback, Groq fast/cheap fallback) plus Whisper for transcription** | The AI SDK gives one `generateText` / `streamText` / `embed` interface across providers; the fallback chain keeps Memora available when one provider is degraded and lets us route latency-sensitive calls to Groq. Whisper is the default transcription model and is exposed through the same provider abstraction. |
| Env validation | **Zod + `@t3-oss/env-nextjs`** | Validates server and client env at boot, and supports `SKIP_ENV_VALIDATION=1` for builds in environments without secrets. |
| Forms | **react-hook-form + zod resolvers** | Form state stays on the client, the same Zod schema validates client and server, no duplication. |
| Theming | **next-themes** | System / light / dark with no flash. |
| Icons | **lucide-react** | Tree-shakeable, matches shadcn/ui. |
| Rate limiting | **`@upstash/ratelimit` with in-memory fallback** | Production rate limits via Upstash Redis when configured, in-memory limiter when env vars are absent so local dev and CI builds still work. |
| Sanitization | **isomorphic-dompurify** | Same sanitiser on server and client for any user-supplied HTML or markdown that gets rendered. |
| Testing | **Vitest** | Fast Vite-native runner for pure helpers (chunker, fallback chooser, permission checker, prompt builders, env validator). Integration against Supabase / OpenAI / Anthropic / Groq is out of scope for unit tests. |

## 3. Folder Structure

```
.
├── ARCHITECTURE.md              This document.
├── DEPLOYMENT.md                Vercel + Supabase runbook (added in FEAT-006).
├── README.md                    Project intro, quick commands, doc links.
├── .gitignore                   Standard Node/Next.js ignores; keeps drizzle/ tracked.
├── .env.example                 All env vars Memora reads, documented.
├── package.json                 pnpm workspace at repo root.
├── pnpm-lock.yaml               Locked dependency graph.
├── tsconfig.json                Strict TS, path aliases (@/...).
├── next.config.ts               Next.js config (image domains, headers, MDX if needed).
├── tailwind.config.ts           Tailwind v4 theme tokens.
├── postcss.config.mjs           PostCSS pipeline for Tailwind.
├── eslint.config.mjs            Flat ESLint config (Next + TypeScript + import order).
├── .prettierrc                  Formatting rules.
├── drizzle.config.ts            drizzle-kit config (schema path, dialect, out dir).
├── app/                         Next.js App Router routes.
│   ├── (marketing)/             Public landing pages.
│   │   └── page.tsx             Landing page.
│   ├── (auth)/                  Login, signup, password recovery.
│   │   ├── login/page.tsx
│   │   └── signup/page.tsx
│   ├── auth/callback/route.ts   Supabase OAuth/magic-link callback.
│   ├── (app)/                   Authenticated app shell.
│   │   ├── dashboard/           Daily summary entry point.
│   │   ├── meetings/            Upload, transcript view, action items.
│   │   ├── knowledge/           Document upload, search, chat-with-docs.
│   │   ├── tasks/               Task list, AI prioritisation.
│   │   ├── projects/            Project boards.
│   │   ├── team/                Members, invites, roles.
│   │   └── settings/            Org and personal settings.
│   └── api/                     Route handlers for cron and AI streaming.
│       ├── cron/daily-summary/route.ts
│       └── ai/chat/route.ts
├── src/                         Non-route source.
│   ├── env.ts                   Zod-validated env via @t3-oss/env-nextjs.
│   ├── middleware.ts            Supabase session refresh + auth gate.
│   ├── db/
│   │   ├── schema.ts            Drizzle tables and relations.
│   │   ├── index.ts             Drizzle client (server-only).
│   │   └── queries/             Domain-grouped queries (meetings, tasks, kb, ...).
│   └── lib/
│       ├── supabase/
│       │   ├── server.ts        createServerClient (uses next/headers cookies).
│       │   ├── browser.ts       createBrowserClient.
│       │   └── middleware.ts    Edge-safe client for session refresh.
│       ├── ai/
│       │   ├── providers.ts     OpenAI / Anthropic / Groq adapters.
│       │   ├── fallback.ts      Deterministic fallback chooser with retries.
│       │   ├── embed.ts         Embedding helper (1536-dim).
│       │   ├── transcribe.ts    Whisper wrapper.
│       │   └── prompts.ts       Centralised prompt templates.
│       ├── auth/
│       │   ├── permissions.ts   Per-action RBAC checks.
│       │   └── rbac.ts          Role definitions and grants.
│       ├── security/
│       │   ├── ratelimit.ts     Upstash with in-memory fallback.
│       │   └── sanitize.ts      DOMPurify wrapper.
│       └── rag/
│           ├── chunk.ts         Text chunker (token-aware).
│           ├── index.ts         Embed + insert into knowledge_chunks.
│           └── retrieve.ts      Vector search + rerank.
├── components/                  Reusable UI.
│   ├── ui/                      shadcn/ui primitives.
│   ├── nav/                     Top nav.
│   ├── sidebar/                 App sidebar.
│   └── theme-provider.tsx       next-themes wrapper.
├── drizzle/                     Generated migration SQL (committed).
├── docs/
│   └── REVIEWS.md               Per-feature self code review log.
├── public/                      Static assets.
├── tests/                       Vitest unit tests for pure helpers.
└── legacy/
    └── muslim-match-maker/      Archived prior project; not built or deployed.
```

## 4. Data Model Overview

All tables live in Postgres (Supabase) and are defined in `src/db/schema.ts`. Every domain row carries an `organization_id` so RBAC and Postgres RLS can scope rows to the org.

| Table | Purpose | Key foreign keys |
| --- | --- | --- |
| **profiles** | One row per Supabase auth user; display name, avatar, default org. | `id` references `auth.users.id`. |
| **organizations** | Tenant root; one row per workspace. | none. |
| **organization_members** | Join table mapping users to orgs with a role (owner / admin / member / viewer). | `organization_id` -> `organizations.id`, `user_id` -> `auth.users.id`. |
| **meetings** | A meeting record: title, scheduled_at, status (uploaded / transcribing / ready / failed), audio storage path, owner. | `organization_id`, `created_by` -> `profiles.id`. |
| **transcript_segments** | One row per transcribed chunk of a meeting with speaker label, start_ms, end_ms, text. | `meeting_id` -> `meetings.id`. |
| **action_items** | Extracted action items with assignee, due_date, status, source segment, AI confidence. | `meeting_id` -> `meetings.id`, `assignee_id` -> `profiles.id`, optional `task_id` -> `tasks.id` once promoted. |
| **knowledge_documents** | Uploaded or pasted source documents: title, mime_type, storage path, status. | `organization_id`, `created_by` -> `profiles.id`. |
| **knowledge_chunks** | RAG units: chunk text, position, token_count, and a `vector(1536)` embedding column for pgvector similarity search. | `document_id` -> `knowledge_documents.id`. |
| **projects** | A project bucket for tasks; name, description, status, color. | `organization_id`, `created_by` -> `profiles.id`. |
| **tasks** | A task: title, description, status, priority, ai_priority_score, due_date, assignee, project. | `organization_id`, `project_id` -> `projects.id`, `assignee_id` -> `profiles.id`, optional `meeting_id` -> `meetings.id` if it was promoted from an action item. |
| **task_dependencies** | Directed dependency edges between tasks (blocker -> blocked). | `blocker_task_id` -> `tasks.id`, `blocked_task_id` -> `tasks.id`. |
| **daily_summaries** | Per-user daily digest: summary_date, content (markdown), insights (jsonb), generated_by_provider. | `organization_id`, `user_id` -> `profiles.id`. |
| **audit_log** | Append-only record of sensitive actions (role change, deletion, export) for compliance. | `organization_id`, `actor_id` -> `profiles.id`, optional `target_id`. |

Vector similarity is implemented with the `pgvector` extension and an IVFFLAT index on `knowledge_chunks.embedding`.

## 5. Auth and Permissions

Authentication is handled by Supabase Auth, which issues JWTs delivered as HTTP-only cookies. The Next.js middleware (`src/middleware.ts`) runs on every request, refreshes the session via the Supabase middleware client, and bounces unauthenticated requests away from `(app)` routes.

Authorization is enforced in the application, not just at the database. Every server action and route handler calls `requirePermission(actor, organizationId, action, resource)` from `src/lib/auth/permissions.ts` before touching the database. Roles are defined in `src/lib/auth/rbac.ts`:

- **owner**: full control, including billing and member management.
- **admin**: member management, all data CRUD.
- **member**: full data CRUD on resources they belong to; cannot manage members or billing.
- **viewer**: read-only.

Database access from server contexts uses the Supabase service role through Drizzle. We still enable Postgres Row Level Security on every table as defense in depth, even though the primary enforcement point is the application layer. The browser never holds the service role key.

## 6. AI Architecture

`src/lib/ai/` holds a single provider abstraction. Callers use one interface and never import provider SDKs directly:

- **Provider abstraction.** Each provider exposes the same `generateText`, `streamText`, `embed`, and (for OpenAI) `transcribe` surface. The Vercel AI SDK is the implementation backbone.
- **Deterministic fallback ordering.** OpenAI is primary, Anthropic is the secondary fallback for chat / extraction, Groq is the tertiary fallback for latency-sensitive paths and a cheap mass-summarisation tier. Order is configured per call type (chat, extraction, summarisation, embedding) and is deterministic so traces are reproducible.
- **Retries with exponential backoff.** Each provider gets up to N retries with jittered backoff before the chooser falls through to the next provider.
- **Per-provider timeouts.** Hard timeouts so a slow provider cannot pin a request; the chooser then advances.
- **Per-user rate limiting.** AI routes are gated through `src/lib/security/ratelimit.ts` so a single user cannot exhaust the org's quota.
- **Centralised prompt templates.** Prompts live in `src/lib/ai/prompts.ts` so we can A/B and version them centrally.
- **Structured outputs validated with Zod.** Action-item extraction, task prioritisation, and daily-summary outputs are typed schemas; the chooser retries on schema-validation failure before falling through to the next provider.

## 7. Security

- **Rate limiting** on auth, AI, and upload routes via `@upstash/ratelimit`, with an in-memory limiter fallback so local dev and offline CI builds still pass. Every mutating server action and every POST/PUT/PATCH/DELETE route handler under `app/api/**` calls one of the named limiters (`authLimiter`, `aiLimiter`, `uploadLimiter`, `defaultLimiter`); the audit lives in `docs/REVIEWS.md` under FEAT-006.
- **Input sanitization, persist-time vs render-time.** Memora handles two distinct kinds of user-supplied text and applies sanitisation at different points for each:
  - **User-pasted text and form inputs are sanitised at persist time** via `sanitizeText` in `src/lib/security/sanitize.ts` (a DOMPurify wrapper). This covers task titles and descriptions, project names and descriptions, knowledge document titles and bodies, meeting titles, pasted transcripts, invite emails, and onboarding workspace names. The string written to Postgres is already safe to render anywhere, so we never have to remember to sanitise on read.
  - **AI-generated markdown is sanitised at render time, not persist time.** Meeting summaries, daily-summary digests, and chat completions are stored verbatim so we keep an exact audit trail of what the model produced. Whenever those strings are rendered as HTML (markdown to HTML), the rendering surface runs them through `sanitizeHtml` immediately before injecting. Persisting the raw model output preserves provenance, lets us re-render with a different markdown pipeline later, and keeps prompt-injection forensics readable.
  - **Programmatic UUIDs and enum values are validated by Zod**, never sanitised; sanitisation would mask invalid input rather than reject it.
- **Signed Supabase Storage URLs** for audio and document uploads; raw object paths never leak to the browser.
- **CSRF protection** via SameSite=Lax cookies plus Origin checks on POST handlers.
- **CSP and security headers** set in `next.config.ts`. The CSP allow-list pulls the Supabase host from `NEXT_PUBLIC_SUPABASE_URL` (with a `*.supabase.co` fallback) and explicitly lists the three AI provider hosts (`api.openai.com`, `api.anthropic.com`, `api.groq.com`) under `connect-src`. Realtime websockets land under the matching `wss://` origin. `script-src` allows `'unsafe-eval'` only in development (Next HMR); production drops it. `style-src` keeps `'unsafe-inline'` because Tailwind v4 + shadcn/ui inject inline styles for CSS variables and animations. `frame-ancestors 'none'` plus `X-Frame-Options: DENY` prevent click-jacking on legacy and modern browsers alike. Strict-Transport-Security pins HTTPS for two years and is preload-eligible.
- **Secrets only on the server.** The Supabase service role key, AI provider keys, and Upstash credentials are server-only env vars; client code uses `NEXT_PUBLIC_*` for the anon key and project URL only.
- **Server-side RBAC** enforced before every database mutation, with Postgres RLS as defense in depth.

## 8. Deployment Overview

Memora deploys to Vercel with Supabase as the managed database, auth, and storage backend. The full step-by-step runbook (Supabase project creation, env wiring, Drizzle migration, Vercel project setup, cron triggers for the daily summary) lives in `DEPLOYMENT.md`, which is added in FEAT-006.

## 9. Decision Log

**Why Memora at the repo root with MuslimMatchMaker archived under `legacy/`.** The existing repo had a one-commit drop of an unrelated Vite/React PWA at the root. Vercel deploys cleanest from the repository root with a top-level `package.json`. Putting Memora at the root and moving the prior project under `legacy/muslim-match-maker/` (via `git mv`) keeps the deployment trivial, preserves the prior commit's history through git renames, and makes it obvious to future readers that the old code is not part of the new product.

**Why Drizzle and Supabase together.** They solve different problems and combine well. Supabase gives us managed Postgres (with `pgvector`), Auth, and Storage with one set of credentials and a free tier we can ship on. Drizzle gives us type-safe schema, queries, relations, and offline-generated migrations that we own and check in. We use Drizzle for everything schema- and query-related, and Supabase for Auth, Storage, the underlying Postgres, and Row Level Security as defense in depth. We do not use the Supabase JS client for data access from server code; that goes through Drizzle on the service role connection.

**Why the three-provider AI fallback (OpenAI primary, Anthropic fallback, Groq fast/cheap fallback).** Single-provider AI is an availability and cost risk. OpenAI gives us the strongest baseline quality and the only first-party Whisper transcription, so it is primary. Anthropic gives us a comparable-quality independent fallback so a single vendor incident does not take Memora down, and Claude often handles long-context summarisation better. Groq gives us very fast, very cheap inference for latency-sensitive paths (action-item extraction during a live meeting) and a mass-summarisation tier for daily digests. The fallback is deterministic and per-call-type so traces are reproducible.

**Why pgvector instead of an external vector DB.** Memora's RAG corpus is per-org and small to medium scale; the dominant join is "find the top-k chunks for documents this user can read in this organisation," which is naturally a SQL filter plus a similarity search. `pgvector` keeps that as one query against one database, with the same RLS and RBAC story as every other table, and removes a network hop, a second vendor, and a second copy of the access-control rules. If we ever outgrow it we can swap out `src/lib/rag/retrieve.ts` without touching the rest of the system.
