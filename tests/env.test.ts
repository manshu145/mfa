import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

function resetEnv() {
  for (const k of Object.keys(process.env)) {
    delete process.env[k];
  }
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (typeof v === 'string') process.env[k] = v;
  }
}

async function loadEnvModule() {
  vi.resetModules();
  return await import('@/src/env');
}

describe('env validation', () => {
  beforeEach(() => {
    resetEnv();
  });

  afterEach(() => {
    resetEnv();
  });

  it('bypasses validation when SKIP_ENV_VALIDATION=1', async () => {
    process.env.SKIP_ENV_VALIDATION = '1';
    // Clear the optional vars to prove validation is genuinely skipped.
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.DATABASE_URL;

    const mod = await loadEnvModule();
    expect(mod.env).toBeDefined();
  });

  it('passes with valid env values', async () => {
    process.env.SKIP_ENV_VALIDATION = '0';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db';
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';

    const mod = await loadEnvModule();
    expect(mod.env).toBeDefined();
  });

  it('rejects an invalid DATABASE_URL when validation is enabled', async () => {
    process.env.SKIP_ENV_VALIDATION = '0';
    process.env.DATABASE_URL = 'this-is-not-a-url';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';

    // @t3-oss/env-nextjs throws when validation fails.
    await expect(loadEnvModule()).rejects.toBeTruthy();
  });
});
