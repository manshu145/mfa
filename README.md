# Memora

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript)](https://www.typescriptlang.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth%20%2B%20Storage-3FCF8E?logo=supabase)](https://supabase.com)
[![Drizzle](https://img.shields.io/badge/Drizzle-ORM-C5F74F?logo=drizzle)](https://orm.drizzle.team)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](#license)

Memora is an AI-powered "second brain + meeting companion" SaaS. It records and transcribes meetings, extracts action items, organises team knowledge into a searchable RAG-backed knowledge base, manages tasks and projects with AI prioritisation, and produces an automatic daily summary so nothing falls through the cracks. Built on Next.js 15, Supabase, Drizzle ORM, and a three-provider AI fallback chain (OpenAI, Anthropic, Groq).

## Features

1. **AI Meeting Notetaker + Action Items.** Upload an audio file or paste a transcript. Memora transcribes (Whisper), summarises, and extracts owner-tagged action items that you can promote to tasks in one click.
2. **Smart Knowledge Base with RAG.** Drop in `.txt` and `.md` files (or paste content). Memora chunks, embeds, and stores them in Postgres with `pgvector`, then answers natural-language questions with citations back to the source chunks.
3. **Automatic Daily Summary and Insights.** A scheduled Vercel Cron job rolls up each user's meetings, completed and overdue tasks, and notable knowledge-base activity into a personalised digest at 13:00 UTC every day.
4. **Tasks and Projects with AI Prioritisation.** Tasks belong to projects, can depend on other tasks, and get an AI-generated priority score that takes due dates, dependencies, and stated goals into account.
5. **Multi-user Collaboration with Permissions.** Every resource is scoped to an organisation. Members carry one of four roles (owner, admin, member, viewer) and every server action enforces RBAC before touching the database.

## Quick start

Prerequisites: Node.js 22.x, pnpm 11.x, and a Supabase project with the `vector` extension enabled (see [DEPLOYMENT.md](./DEPLOYMENT.md) for managed setup).

```bash
git clone https://github.com/manshu145/mfa.git memora
cd memora
pnpm install
cp .env.example .env.local
# Edit .env.local and set:
#   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
#   SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL,
#   OPENAI_API_KEY (required), ANTHROPIC_API_KEY, GROQ_API_KEY,
#   CRON_SECRET, NEXT_PUBLIC_APP_URL.
pnpm db:generate                    # generate Drizzle migrations (offline)
psql "$DATABASE_URL" -f drizzle/0000_overrated_multiple_man.sql
psql "$DATABASE_URL" -f drizzle/0001_huge_mister_fear.sql
pnpm dev                            # http://localhost:3000
```

The verification pipeline (mirrors CI):

```bash
pnpm lint
pnpm typecheck
pnpm test --run
SKIP_ENV_VALIDATION=1 pnpm build
```

## Architecture at a glance

```
                 +--------------------+
                 |  Next.js 15 app/   |
                 |  (RSC + Server     |
                 |   Actions + API)   |
                 +----------+---------+
                            |
              +-------------+--------------+
              |                            |
     +--------v--------+         +---------v---------+
     |  Supabase       |         |  Drizzle ORM      |
     |  Auth + Storage |         |  Postgres +       |
     |  (cookies, JWT) |         |  pgvector         |
     +--------+--------+         +---------+---------+
              |                            |
              +-------------+--------------+
                            |
                  +---------v---------+
                  |  AI fallback      |
                  |  src/lib/ai/      |
                  +---------+---------+
                            |
   +------------------------+------------------------+
   |                        |                        |
+--v--+                  +--v--+                  +--v--+
| OpenAI|  ->  failover  | Anthropic | -> failover | Groq |
| (primary,             | (long-context           | (low-latency,
|  Whisper, embed)      |  summarisation)         |  cheap mass)
+-------+                +-----------+              +------+
```

The AI helper in `src/lib/ai/fallback.ts` tries OpenAI first, falls through to Anthropic on synchronous errors or schema-validation failures, then to Groq. The order is configurable per call type (chat, extraction, summarisation, embedding).

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md): folder structure, tech stack, data model, auth, AI architecture, security posture, and the decision log.
- [DEPLOYMENT.md](./DEPLOYMENT.md): step-by-step Vercel + Supabase deployment runbook with env wiring, migrations, cron setup, and rollback.
- [docs/REVIEWS.md](./docs/REVIEWS.md): per-feature self code review log (bugs, edge cases, security, UX, follow-ups) plus the final ship-readiness checklist.

## Repository layout

```
.
|-- app/                  Next.js App Router (route groups (marketing), (auth), (app), api/)
|-- src/                  Non-route source: db, lib, env, middleware
|   |-- db/               Drizzle schema, queries, client
|   |-- lib/ai/           Provider abstraction and fallback chain
|   |-- lib/auth/         Permissions, RBAC, session helpers
|   |-- lib/security/     Rate limiter and DOMPurify wrapper
|   |-- lib/rag/          Chunking, indexing, retrieval
|   `-- lib/insights/     Daily summary and AI prioritisation
|-- components/           UI: shadcn primitives + feature components
|-- drizzle/              Generated, checked-in migration SQL
|-- docs/REVIEWS.md       Per-feature self code review log
|-- tests/                Vitest unit tests (pure helpers only)
|-- public/               Static assets
`-- legacy/               Archived prior project, not built or deployed
```

## Tech stack

- Next.js 15 (App Router, Server Actions, streaming)
- React 19 (server components by default)
- TypeScript (strict)
- Tailwind CSS v4 + shadcn/ui + Radix
- Supabase (Auth, Postgres, Storage, Realtime)
- Drizzle ORM with checked-in migrations
- Vercel AI SDK with OpenAI, Anthropic, and Groq adapters
- `@upstash/ratelimit` with an in-memory fallback for local dev
- `isomorphic-dompurify` for sanitisation
- Vitest for unit tests

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the Next.js dev server on `http://localhost:3000`. |
| `pnpm build` | Production build. Use `SKIP_ENV_VALIDATION=1` for offline CI builds. |
| `pnpm start` | Serve the production build locally. |
| `pnpm lint` | ESLint flat config. |
| `pnpm typecheck` | `tsc --noEmit` against the strict config. |
| `pnpm test --run` | Vitest in single-run mode (used in CI). |
| `pnpm db:generate` | Regenerate Drizzle migrations from `src/db/schema.ts`. |
| `pnpm db:studio` | Open Drizzle Studio against `DATABASE_URL`. |
| `pnpm format` | Prettier write. |

## License

MIT.
