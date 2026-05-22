import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

export interface LimiterResult {
  success: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

export interface Limiter {
  limit(identifier: string): Promise<LimiterResult>;
}

interface InMemoryConfig {
  limit: number;
  windowMs: number;
}

/**
 * Single-process in-memory limiter. Used when UPSTASH_* env vars are unset
 * (sandbox, local dev). Not safe for multi-instance production deployments;
 * production should set the Upstash env vars to switch to the distributed
 * limiter automatically.
 */
class InMemoryLimiter implements Limiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly config: InMemoryConfig) {}

  async limit(identifier: string): Promise<LimiterResult> {
    const now = Date.now();
    const existing = this.buckets.get(identifier);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + this.config.windowMs;
      this.buckets.set(identifier, { count: 1, resetAt });
      return {
        success: true,
        limit: this.config.limit,
        remaining: this.config.limit - 1,
        resetAt,
      };
    }
    if (existing.count >= this.config.limit) {
      return {
        success: false,
        limit: this.config.limit,
        remaining: 0,
        resetAt: existing.resetAt,
      };
    }
    existing.count += 1;
    return {
      success: true,
      limit: this.config.limit,
      remaining: this.config.limit - existing.count,
      resetAt: existing.resetAt,
    };
  }

  /** Test-only: clears all bucket state. */
  reset() {
    this.buckets.clear();
  }
}

class UpstashLimiter implements Limiter {
  constructor(private readonly inner: Ratelimit) {}
  async limit(identifier: string): Promise<LimiterResult> {
    const r = await this.inner.limit(identifier);
    return {
      success: r.success,
      limit: r.limit,
      remaining: r.remaining,
      resetAt: r.reset,
    };
  }
}

interface BuildOptions {
  prefix: string;
  limit: number;
  windowMs: number;
}

let cachedRedis: Redis | null = null;
function getRedisOrNull(): Redis | null {
  if (cachedRedis) return cachedRedis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  cachedRedis = new Redis({ url, token });
  return cachedRedis;
}

export function buildLimiter(opts: BuildOptions): Limiter {
  const redis = getRedisOrNull();
  if (redis) {
    const windowSeconds = Math.max(1, Math.round(opts.windowMs / 1000));
    return new UpstashLimiter(
      new Ratelimit({
        redis,
        prefix: opts.prefix,
        limiter: Ratelimit.slidingWindow(opts.limit, `${windowSeconds} s`),
        analytics: false,
      }),
    );
  }
  return new InMemoryLimiter({ limit: opts.limit, windowMs: opts.windowMs });
}

/* -------------------------------------------------------------------------- */
/* Named limiters                                                              */
/* -------------------------------------------------------------------------- */

export const authLimiter = buildLimiter({
  prefix: 'rl:auth',
  limit: 10,
  windowMs: 60_000,
});

export const aiLimiter = buildLimiter({
  prefix: 'rl:ai',
  limit: 20,
  windowMs: 60_000,
});

export const uploadLimiter = buildLimiter({
  prefix: 'rl:upload',
  limit: 5,
  windowMs: 60_000,
});

export const defaultLimiter = buildLimiter({
  prefix: 'rl:default',
  limit: 60,
  windowMs: 60_000,
});

/** Test-only export so tests can build isolated in-memory limiters. */
export { InMemoryLimiter };
