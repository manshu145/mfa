/**
 * Drizzle client (singleton).
 *
 * Why postgres-js (not pg): smaller, faster, and the Drizzle team's
 * recommended driver for serverless / edge-friendly Node deployments.
 *
 * Pattern: a single connection pool reused across module reloads in dev
 * (HMR would otherwise leak connections). Globals are scoped with a Symbol
 * so we don't collide with anything else.
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { requireEnv } from "@/lib/env";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  __examforgePg?: ReturnType<typeof postgres>;
};

function createClient() {
  const url = requireEnv("DATABASE_URL");
  return postgres(url, {
    // Supabase pooler caps connections; keep this conservative.
    max: 10,
    // Auto-reconnect on transient errors.
    idle_timeout: 30,
    // We use prepared statements via Drizzle, so leave this on.
    prepare: true,
  });
}

const client = globalForDb.__examforgePg ?? createClient();
if (process.env.NODE_ENV !== "production") {
  globalForDb.__examforgePg = client;
}

export const db = drizzle(client, { schema, logger: false });
export type Database = typeof db;
export { schema };
