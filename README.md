# ExamForge

> Your AI Mentor for UPSC, NEET, JEE & State PSC Exams

An AI-native preparation platform: personalized study planner, descriptive
answer evaluator, adaptive mocks, doubt solver, PYQ + Current Affairs analyzer,
and progress analytics. Built for India's toughest competitive exams.

---

## Tech stack

| Layer        | Choice                                              |
| ------------ | --------------------------------------------------- |
| Framework    | Next.js 15 (App Router) + TypeScript                |
| Styling      | Tailwind CSS v4 + shadcn/ui (new-york)              |
| Auth         | Supabase Auth (email + Google OAuth)                |
| Database     | Supabase Postgres + Drizzle ORM                     |
| Payments     | Stripe (Checkout + Customer Portal + webhooks)      |
| AI           | Groq (chat) + OpenAI (descriptive evaluation)       |
| Forms        | React Hook Form + Zod                               |
| Toasts       | Sonner                                              |
| Charts       | Recharts                                            |
| Deployment   | Vercel (app) + Supabase (DB)                        |

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env.local
# fill in Supabase / Stripe / AI provider keys

# 3. Run dev server
npm run dev
```

Open <http://localhost:3000>.

## Scripts

| Script              | What it does                                     |
| ------------------- | ------------------------------------------------ |
| `npm run dev`       | Local dev server                                 |
| `npm run build`     | Production build                                 |
| `npm run start`     | Run the production build                         |
| `npm run lint`      | ESLint (Next.js core-web-vitals + TS)            |
| `npm run typecheck` | `tsc --noEmit`                                   |
| `npm run db:generate` | Drizzle: emit SQL migrations from schema       |
| `npm run db:migrate`  | Drizzle: apply migrations to `DATABASE_URL`    |
| `npm run db:push`     | Drizzle: push schema directly (dev only)       |
| `npm run db:studio`   | Drizzle Studio (browse the DB)                 |
| `npm run db:seed`     | Seed exams / subjects / topics                 |

## Project layout

```
src/
├── app/
│   ├── (marketing)/      # Public pages (landing, pricing, about)
│   ├── (auth)/           # Login / signup screens
│   ├── (app)/            # Protected app shell (dashboard, planner, …)
│   ├── onboarding/       # Post-signup gate
│   └── api/              # Stripe webhooks, AI route handlers
├── components/
│   ├── ui/               # shadcn primitives
│   ├── marketing/        # Public-site components
│   └── …                 # Feature-scoped components
├── lib/                  # env, utils, supabase clients, ai, stripe, db
├── server/actions/       # Server Actions (mutations)
├── hooks/                # Client hooks
└── middleware.ts         # Auth / session refresh
```

Build status of each step is tracked in the chat — this scaffold is **Step 1**.
