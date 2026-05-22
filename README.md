# Memora

Memora is an AI-powered "second brain + meeting companion" SaaS. It records and transcribes meetings, extracts action items, organises team knowledge into a searchable RAG-backed knowledge base, manages tasks and projects with AI prioritisation, and produces an automatic daily summary so nothing falls through the cracks. Built on Next.js 15, Supabase, Drizzle ORM, and a three-provider AI fallback chain (OpenAI, Anthropic, Groq).

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md): folder structure, tech stack, data model, security, and decision log. Read this first.
- DEPLOYMENT.md: Vercel + Supabase deployment runbook (added in a later commit).
- `docs/REVIEWS.md`: per-feature self code review log (added as features land).

## Quick local-dev commands (placeholders)

The Next.js scaffold lands in the next commit. Once it does, the canonical local-dev flow will be:

```bash
pnpm install
cp .env.example .env.local
pnpm db:generate   # offline; regenerate Drizzle migrations after schema changes
pnpm dev           # http://localhost:3000
```

The verification pipeline is:

```bash
pnpm lint
pnpm typecheck
pnpm test --run
pnpm build
```

## Repository layout

- `legacy/muslim-match-maker/`: archived prior project, retained for git history. Not wired into Memora.
- Everything else at the repo root belongs to Memora and is described in `ARCHITECTURE.md`.

## License

MIT.
