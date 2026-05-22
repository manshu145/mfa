import { describe, expect, it } from 'vitest';

import { InMemoryLimiter } from '@/src/lib/security/ratelimit';

describe('InMemoryLimiter', () => {
  it('allows requests up to the limit and blocks the next one', async () => {
    const limiter = new InMemoryLimiter({ limit: 3, windowMs: 60_000 });

    const results = [];
    for (let i = 0; i < 4; i += 1) {
      results.push(await limiter.limit('user-1'));
    }

    expect(results.map((r) => r.success)).toEqual([true, true, true, false]);
    expect(results[0].remaining).toBe(2);
    expect(results[2].remaining).toBe(0);
    expect(results[3].remaining).toBe(0);
  });

  it('isolates buckets by identifier', async () => {
    const limiter = new InMemoryLimiter({ limit: 1, windowMs: 60_000 });

    const a1 = await limiter.limit('a');
    const a2 = await limiter.limit('a');
    const b1 = await limiter.limit('b');

    expect(a1.success).toBe(true);
    expect(a2.success).toBe(false);
    expect(b1.success).toBe(true);
  });

  it('resets after the window expires', async () => {
    const limiter = new InMemoryLimiter({ limit: 1, windowMs: 5 });

    expect((await limiter.limit('user-1')).success).toBe(true);
    expect((await limiter.limit('user-1')).success).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect((await limiter.limit('user-1')).success).toBe(true);
  });
});
