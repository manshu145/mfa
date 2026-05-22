import 'server-only';

import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import * as schema from './schema';

/**
 * Lazy postgres-js + Drizzle client. We deliberately do NOT instantiate at
 * module import time so `pnpm build` succeeds with placeholder env values.
 * The first call to `getDb()` will throw a clear error if `DATABASE_URL` is
 * missing.
 */

type DB = PostgresJsDatabase<typeof schema>;

let cachedSql: Sql | null = null;
let cachedDb: DB | null = null;

export function getDb(): DB {
  if (cachedDb) return cachedDb;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Configure it in your environment to connect to Postgres.',
    );
  }
  cachedSql = postgres(url, { prepare: false });
  cachedDb = drizzle(cachedSql, { schema });
  return cachedDb;
}

export type Database = DB;
export { schema };
