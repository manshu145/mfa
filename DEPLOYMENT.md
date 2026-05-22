# Memora deployment runbook (Vercel + Supabase)

This runbook walks through a from-scratch production deployment of Memora to Vercel with Supabase as the database, auth, and storage backend. Every command is copy-pasteable. Every value to fill in is wrapped in `${...}`. Where a step depends on the Supabase or Vercel UI, the navigation path is described in prose so you can follow along without screenshots.

The whole thing takes about 30 minutes the first time.

## 1. Prerequisites

You will need:

- A **GitHub account** with push access to a fork or a copy of this repository (`https://github.com/manshu145/mfa`).
- A **Vercel account** with access to deploy a Next.js project (any plan; Hobby is fine for a single-tenant launch).
- A **Supabase account** with access to create a new project (Free tier is enough for a small team; upgrade to Pro before turning on Vercel Cron in production).
- An **OpenAI API key** with access to `gpt-4o`, `gpt-4o-mini`, `whisper-1`, and `text-embedding-3-small`. Required.
- An **Anthropic API key** with access to `claude-3-5-sonnet-20241022`. Recommended; the AI fallback chain calls Anthropic when OpenAI fails or returns a schema-invalid response.
- A **Groq API key**. Recommended for the cheap, fast tier used by mass summarisation and the streaming-chat fallback.
- Optional: an **Upstash Redis** database for distributed rate limiting in production. Without this, Memora falls back to a per-instance in-memory limiter, which is fine for a single Vercel region but not safe across regions.
- Local tools: `git`, Node.js 22.x, `pnpm` 11.x, and `psql` (the Postgres CLI).

A 5-minute warm-up that saves time later: run the verification pipeline locally so the build is green before you push. From the repo root:

```bash
pnpm install
cp .env.example .env.local
SKIP_ENV_VALIDATION=1 pnpm build
```

## 2. Supabase project setup

Create the project, enable `pgvector`, run the migrations, create the storage buckets, and configure auth.

**2.1 Create the project.** In the Supabase dashboard click "New project", choose an organisation, set a name (`memora-prod`), set a strong DB password, pick a region close to your Vercel region, and wait for the project to provision. About 2 minutes.

**2.2 Enable the `vector` extension.** In the Supabase dashboard navigate to "Database" -> "Extensions", search for `vector`, and toggle it on. Memora's first migration also runs `CREATE EXTENSION IF NOT EXISTS vector`, but enabling it through the UI first avoids a permission error if your role cannot create extensions inline.

**2.3 Apply the Drizzle migrations.** From a local clone:

```bash
git clone https://github.com/manshu145/mfa.git memora
cd memora
pnpm install
pnpm db:generate                  # offline; idempotent if no schema changes
```

Then apply the SQL files in order. The connection string is in the Supabase dashboard under "Project Settings" -> "Database" -> "Connection string" -> "URI" (use the **direct** connection, not the pooler, for migrations):

```bash
export DATABASE_URL='postgres://postgres:${DB_PASSWORD}@db.${PROJECT_REF}.supabase.co:5432/postgres'
psql "$DATABASE_URL" -f drizzle/0000_overrated_multiple_man.sql
psql "$DATABASE_URL" -f drizzle/0001_huge_mister_fear.sql
psql "$DATABASE_URL" -f drizzle/0002_great_korvac.sql
psql "$DATABASE_URL" -f drizzle/0003_parched_doomsday.sql
```

Migration `0002` converts the invites unique constraint to a partial unique on `status='pending'` so a workspace can re-invite an email whose prior invite was accepted or revoked. Migration `0003` adds the b-tree, HNSW (pgvector cosine) and GIN (English tsvector) indexes that the production read paths depend on. The HNSW index requires `pgvector >= 0.5`; if the version on your Supabase project is older, run `ALTER EXTENSION vector UPDATE;` first.

If you prefer the SQL editor, paste each file's contents into "SQL Editor" -> "New query" and run them in numeric order.

**2.4 Create the Storage bucket.** In "Storage" -> "Create new bucket":

- Bucket name: `meetings`. Public: **off**. File size limit: 25 MB. Allowed MIME types: `audio/*`.

Memora generates short-lived signed URLs for every read; raw object paths never leak to the browser. Knowledge-base documents are stored in Postgres (`knowledge_documents` and `knowledge_chunks` tables) rather than Storage; there is no `documents` bucket to create.

**2.5 Configure Auth providers.** In "Authentication" -> "Providers":

- Enable **Email**. Set "Confirm email" to on if you want email confirmation; off if you want instant access.
- Optional: enable **Google**. Provide the OAuth client id and secret from your Google Cloud project. Add `https://${YOUR_PROJECT_REF}.supabase.co/auth/v1/callback` as an authorised redirect URI in Google Cloud.

In "Authentication" -> "URL Configuration":

- Site URL: `${APP_URL}` (e.g. `https://memora.example.com`).
- Redirect URLs: add `${APP_URL}/auth/callback`. Memora's `app/auth/callback/route.ts` exchanges the code for a session here.

**2.6 Copy the keys.** From "Project Settings" -> "API":

- `Project URL` -> `NEXT_PUBLIC_SUPABASE_URL`
- `anon` public key -> `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `service_role` key -> `SUPABASE_SERVICE_ROLE_KEY` (server-only, never expose to the browser)

From "Project Settings" -> "Database" -> "Connection string" -> "URI":

- The pooler URL (port 6543) -> `DATABASE_URL`. Use the direct URL only for migrations and `pnpm db:studio`.

## 3. Optional Upstash Redis for distributed rate limiting

Without Upstash, `src/lib/security/ratelimit.ts` uses an in-memory limiter. That is fine for a single Vercel region in dev, but in production, where Vercel may scale you across multiple lambda instances, every instance keeps its own counter and a determined client can effectively multiply your quota by the instance count. Upstash gives you one shared counter.

In the [Upstash console](https://console.upstash.com/redis), click "Create database", choose a region close to Vercel, name it `memora-ratelimit`, and create it. Then in "Details" -> "REST API":

- Copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

Memora detects the env vars at boot and silently switches the limiter implementation; no code change required.

## 4. Vercel project setup

In the Vercel dashboard click "Add New" -> "Project", import your GitHub repository, and confirm the framework as **Next.js**. Use the defaults:

- Build command: `pnpm build`
- Output directory: (leave blank, Next.js default)
- Install command: `pnpm install`

Before the first deploy, set the environment variables. In "Settings" -> "Environment Variables", add each row from `.env.example` for the Production scope. Required:

| Key | Value | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | from 2.6 | Public, embedded in the client bundle. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from 2.6 | Public. |
| `SUPABASE_SERVICE_ROLE_KEY` | from 2.6 | **Server-only**. Never check "Expose to browser". |
| `DATABASE_URL` | pooler URL from 2.6 | For Drizzle on the server. |
| `OPENAI_API_KEY` | OpenAI dashboard | Required. |
| `ANTHROPIC_API_KEY` | Anthropic dashboard | Recommended. |
| `GROQ_API_KEY` | Groq dashboard | Recommended. |
| `CRON_SECRET` | a long random string | See `openssl rand -hex 32`. |
| `NEXT_PUBLIC_APP_URL` | `https://memora.example.com` | The production domain (no trailing slash). |
| `UPSTASH_REDIS_REST_URL` | from step 3 | Optional. |
| `UPSTASH_REDIS_REST_TOKEN` | from step 3 | Optional. |

Generate the cron secret locally:

```bash
openssl rand -hex 32
```

Trigger the first deployment ("Deploy" in the Vercel UI, or push to the connected branch). When the deploy completes, set up your custom domain in "Settings" -> "Domains" and update `NEXT_PUBLIC_APP_URL` plus the Supabase redirect URLs to match.

## 5. Vercel Cron

The daily-summary job is wired through `vercel.json` at the repo root:

```json
{
  "crons": [
    { "path": "/api/cron/daily-summary", "schedule": "0 13 * * *" }
  ]
}
```

The schedule (`0 13 * * *`) fires at 13:00 UTC every day. The route handler in `app/api/cron/daily-summary/route.ts` requires an `Authorization: Bearer ${CRON_SECRET}` header, so set `CRON_SECRET` in the Vercel environment variables (step 4) before the first scheduled run. Vercel automatically injects this header for cron requests.

To verify the cron is registered, go to "Settings" -> "Cron Jobs" in the Vercel dashboard. You should see one job pointing at `/api/cron/daily-summary` on the daily schedule. To trigger it manually for a smoke test:

```bash
curl -X GET "${APP_URL}/api/cron/daily-summary" \
  -H "Authorization: Bearer ${CRON_SECRET}"
```

A 200 with `{"processed":N,"failed":0,"total":N}` means it ran end to end. A 401 means `CRON_SECRET` is wrong or unset; a 503 means `DATABASE_URL` is wrong or unreachable.

## 6. Post-deploy verification checklist

Once the production deploy is live, walk through this end-to-end smoke test. It exercises every product surface and is the same checklist used for the FEAT-006 self-review.

1. **Sign up.** Open `${APP_URL}/signup`, register a new account with a fresh email, confirm via the email link if you enabled confirmation, and land on `/onboarding`.
2. **Create the workspace.** Enter an org name and timezone. You should land on `/dashboard`.
3. **Upload a meeting.** Navigate to `/meetings/new`, paste a 1-2 page sample transcript, give it a title, and submit. The detail page should show the transcript, then a generated summary, then a list of action items within ~30 seconds (longer for audio uploads, which run Whisper).
4. **Promote action items.** Click "Convert to task" on at least one extracted action item. It should appear in `/tasks`.
5. **Upload a knowledge document.** Navigate to `/knowledge/new`, paste 500-2000 words of text or upload a `.md` file, submit, and watch the status flip to `ready`.
6. **Run a chat query.** From `/knowledge/chat`, ask a question that should be answerable from the document you just uploaded. The streaming response should land within a couple of seconds and include `[1]`-style citations.
7. **Create a task and run AI prioritisation.** From `/tasks`, click "New task", create 3-4 tasks with different due dates and priorities, then click "AI prioritise". Each task gets an `aiPriorityScore`.
8. **Trigger the daily summary manually.** Run the curl command from step 5 above (or visit `/dashboard` and click the "Generate today's summary" button if you exposed it). A row should appear in the `daily_summaries` table; the dashboard should render it.
9. **Invite a teammate.** From `/team`, send an invite to a second email address you control. Open the invite link, sign up, and confirm both members appear on `/team`.
10. **RBAC spot check.** Sign in as the second member, demote them to `viewer` from the first account, and confirm that mutating buttons on `/tasks` and `/knowledge` are disabled or return a permission error.

If any step fails, jump to section 9 (Troubleshooting).

## 7. Rollback

If a deploy goes bad, recover in two layers: app rollback first, then database rollback only if the schema changed.

**App rollback (Vercel):** in the Vercel dashboard go to "Deployments", find the last known good deploy, click the three-dot menu, and choose "Promote to production". This re-routes traffic immediately. The previous deploy's container is already warm, so the rollback is effectively instant.

**Database rollback (Supabase):**

- If the failing deploy ran a migration, look at `drizzle/meta/_journal.json` on the bad commit to identify which migration was the head.
- Open the Supabase SQL editor and apply a manual `down` migration. Drizzle does not generate down-migrations automatically; the convention is to author the inverse SQL by hand at the time the up-migration is reviewed and store it under `drizzle/down/<migration_name>.sql`. If that file does not exist, the safest path is a point-in-time restore from the Supabase backup tab ("Database" -> "Backups" -> "Point in time recovery") to a moment before the bad migration ran.
- Re-run the previous migration's idempotent guards if any tables were dropped.

For a planned rollback (e.g. shipping a feature flag and turning it off), prefer feature flags or environment-variable toggles over a migration revert; database rollbacks are expensive and risk data loss.

## 8. Cost notes and provider-key precedence

Memora is built so the cheap path is the default and the expensive path is opt-in.

**AI provider precedence**, defined in `src/lib/ai/fallback.ts` and overridden per call type:

- **Chat (`/api/ai/chat`):** OpenAI `gpt-4o` -> Anthropic `claude-3-5-sonnet` -> Groq `llama-3.1-70b-versatile`. The first streamable response wins. The Groq tier is non-streaming (we wrap it in a synthetic data-stream so the client UI is unaware) and only fires if both OpenAI and Anthropic throw synchronously.
- **Action item extraction (meeting summarisation):** OpenAI `gpt-4o` -> Anthropic `claude-3-5-sonnet`. Schema validation runs after each provider; a Zod failure counts as a provider failure and falls through.
- **Embeddings:** OpenAI `text-embedding-3-small` only. We do not fan out embeddings because mixing embedding models inside one index breaks similarity search. If OpenAI is down, indexing is paused (the document goes to `status=failed` and you can re-index later from the document detail page).
- **Transcription:** OpenAI `whisper-1` only. Whisper has no first-party Anthropic or Groq equivalent we trust.
- **Daily summary and task prioritisation:** OpenAI `gpt-4o-mini` -> Groq `llama-3.1-70b-versatile`. The summary path deliberately uses the cheaper OpenAI model and falls through to Groq, which is roughly 100x cheaper, because we run the job once per user per day and minor quality regressions are acceptable.

**What to expect on the bill** (rough order-of-magnitude for 10 active users, 5 meetings per user per week):

- OpenAI: $20 to $60 per month. Whisper transcription is the largest line item; chat is the second.
- Anthropic: $0 to $15 per month. Only fires on OpenAI fallthrough.
- Groq: under $5 per month. Daily summaries and chat fallback only.
- Supabase: free tier covers a 10-user pilot. Move to Pro ($25 per month) before turning on production cron jobs and email auth at scale.
- Vercel: **Pro is recommended for production**. Hobby caps function execution at 10s, which is below the latency of Whisper transcription on a typical 30-minute meeting. The `/api/meetings/[id]/process` route declares `export const maxDuration = 60` (Vercel Pro's ceiling); for longer meetings or higher volumes you should move transcription onto a background queue (Inngest, Vercel Queue, or a Supabase Edge Function) and have the SSE stream surface the eventual result. The SSE poll route declares `maxDuration = 25` (under Hobby's 25s ceiling) so it works on every tier; the meeting detail page's EventSource auto-reconnects across the gap.
- Upstash: free tier is plenty for the rate limiter's traffic.

If a single provider key is missing, the chain skips that provider silently. If **all** providers for a given call type are missing, the route returns a 502 with a structured error body so you can see exactly which providers were tried.

## 9. Troubleshooting

**`relation "knowledge_chunks" does not exist`** at boot. The migrations did not run, or they ran against a different database. Re-check `DATABASE_URL` in Vercel and re-run all four migration files in order (`0000` ... `0003`).

**`extension "vector" does not exist`**. The `pgvector` extension is not enabled. In the Supabase dashboard go to "Database" -> "Extensions" and toggle `vector` on. Then re-run the first migration; it has `CREATE EXTENSION IF NOT EXISTS vector` at the top.

**Auth callback returns 400 / "redirect URL mismatch".** The Supabase Auth "Redirect URLs" allow-list does not include `${APP_URL}/auth/callback`. Add it under "Authentication" -> "URL Configuration", save, and re-test. Also confirm `NEXT_PUBLIC_APP_URL` matches the actual production domain (no trailing slash).

**CORS errors on the chat endpoint.** Memora is same-origin; CORS errors from the browser usually mean the request is going to a different origin than the page. Check that `NEXT_PUBLIC_APP_URL` matches the page origin, and that you are not hitting a preview deployment from the production frontend.

**AI provider 401 / "Incorrect API key"**. The provider key env var is missing or has a stray newline. In Vercel, edit the env var, paste the key fresh (no surrounding quotes, no trailing whitespace), redeploy. Memora retries once and then falls through to the next provider, so a single 401 will not break chat as long as one of the three keys is valid.

**Cron returns 401 "Unauthorized."**. Either `CRON_SECRET` is unset on Vercel, or the `Authorization: Bearer` header you sent does not match. Vercel injects this header for scheduled cron runs automatically; for manual curl you must include it yourself. Generate a fresh secret with `openssl rand -hex 32` and re-set both Vercel env and your local copy.

**Chat returns "All AI providers failed."**. All three providers threw synchronously. Open Vercel logs for the `/api/ai/chat` request, look for the structured `detail` payload in the response body, and confirm at least one provider key is valid.

**Streaming responses cut off mid-sentence.** A reverse proxy or CDN buffered the stream. Memora sets `X-Accel-Buffering: no` and `Cache-Control: no-cache, no-transform` on streaming responses; if you front Vercel with a CDN, configure that CDN to pass them through.

**`pnpm build` fails with "env validation failed"** in CI. Set `SKIP_ENV_VALIDATION=1` for the build step. Memora honours this flag in `src/env.ts` so builds pass even with placeholder values; runtime still validates on the first request.

If you hit something not covered here, the per-feature self-review under `docs/REVIEWS.md` lists known limitations and edge cases that may be related.
