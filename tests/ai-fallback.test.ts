import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AIUnavailableError,
  generateTextWithFallback,
} from '@/src/lib/ai/fallback';
import type { ProviderAdapter } from '@/src/lib/ai/providers';

function makeAdapter(
  name: ProviderAdapter['name'],
  impl: ProviderAdapter['generateText'],
): ProviderAdapter {
  return { name, generateText: impl };
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message = 'http error') {
    super(message);
    this.status = status;
  }
}

describe('generateTextWithFallback', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the first provider result when it succeeds', async () => {
    const openai = makeAdapter('openai', vi.fn(async () => 'hello-openai'));
    const anthropic = makeAdapter('anthropic', vi.fn(async () => 'hello-anthropic'));
    const groq = makeAdapter('groq', vi.fn(async () => 'hello-groq'));

    const result = await generateTextWithFallback({
      prompt: 'hi',
      adapters: [openai, anthropic, groq],
      backoffBaseMs: 1,
      timeoutMs: 1000,
    });

    expect(result.text).toBe('hello-openai');
    expect(result.providerUsed).toBe('openai');
    expect(openai.generateText).toHaveBeenCalledTimes(1);
    expect(anthropic.generateText).not.toHaveBeenCalled();
    expect(groq.generateText).not.toHaveBeenCalled();
  });

  it('retries with backoff on a retryable 429 before falling through', async () => {
    let openaiCalls = 0;
    const openai = makeAdapter('openai', async () => {
      openaiCalls += 1;
      if (openaiCalls < 3) throw new HttpError(429, 'rate limit');
      throw new HttpError(429, 'still rate limited');
    });
    const anthropic = makeAdapter('anthropic', vi.fn(async () => 'fallback-text'));
    const groq = makeAdapter('groq', vi.fn(async () => 'never-called'));

    const result = await generateTextWithFallback({
      prompt: 'hi',
      adapters: [openai, anthropic, groq],
      backoffBaseMs: 1,
      maxRetriesPerProvider: 2,
      timeoutMs: 500,
    });

    // OpenAI was retried (1 + 2 retries = 3 attempts) before falling through.
    expect(openaiCalls).toBe(3);
    expect(result.providerUsed).toBe('anthropic');
    expect(result.text).toBe('fallback-text');
    // The attempts log captures every failure plus the successful call.
    expect(result.attempts.filter((a) => a.provider === 'openai').length).toBe(3);
    expect(result.attempts.some((a) => a.provider === 'anthropic' && a.error === 'ok')).toBe(
      true,
    );
  });

  it('switches OpenAI -> Anthropic on a non-retryable error', async () => {
    const openai = makeAdapter('openai', async () => {
      throw new Error('permanent failure (auth)');
    });
    const anthropic = makeAdapter('anthropic', vi.fn(async () => 'ok-from-anthropic'));
    const groq = makeAdapter('groq', vi.fn(async () => 'never-called'));

    const result = await generateTextWithFallback({
      prompt: 'hi',
      adapters: [openai, anthropic, groq],
      backoffBaseMs: 1,
      maxRetriesPerProvider: 2,
      timeoutMs: 500,
    });

    expect(result.providerUsed).toBe('anthropic');
    expect(result.text).toBe('ok-from-anthropic');
    expect(anthropic.generateText).toHaveBeenCalledTimes(1);
    expect(groq.generateText).not.toHaveBeenCalled();
  });

  it('falls all the way through to Groq when both prior providers exhaust', async () => {
    const openai = makeAdapter('openai', async () => {
      throw new HttpError(503, 'down');
    });
    const anthropic = makeAdapter('anthropic', async () => {
      throw new HttpError(500, 'down');
    });
    const groq = makeAdapter('groq', vi.fn(async () => 'groq-result'));

    const result = await generateTextWithFallback({
      prompt: 'hi',
      adapters: [openai, anthropic, groq],
      backoffBaseMs: 1,
      maxRetriesPerProvider: 1,
      timeoutMs: 500,
    });

    expect(result.providerUsed).toBe('groq');
    expect(result.text).toBe('groq-result');
  });

  it('throws AIUnavailableError when every provider fails, with attempts populated', async () => {
    const openai = makeAdapter('openai', async () => {
      throw new HttpError(500, 'down');
    });
    const anthropic = makeAdapter('anthropic', async () => {
      throw new HttpError(500, 'down');
    });
    const groq = makeAdapter('groq', async () => {
      throw new HttpError(500, 'down');
    });

    const promise = generateTextWithFallback({
      prompt: 'hi',
      adapters: [openai, anthropic, groq],
      backoffBaseMs: 1,
      maxRetriesPerProvider: 1,
      timeoutMs: 500,
    });

    await expect(promise).rejects.toBeInstanceOf(AIUnavailableError);
    try {
      await promise;
    } catch (err) {
      const e = err as AIUnavailableError;
      expect(e.attempts.length).toBeGreaterThanOrEqual(3);
      const providersTried = new Set(e.attempts.map((a) => a.provider));
      expect(providersTried.has('openai')).toBe(true);
      expect(providersTried.has('anthropic')).toBe(true);
      expect(providersTried.has('groq')).toBe(true);
    }
  });

  it('aborts a slow provider on the per-call timeout and moves on', async () => {
    const openai = makeAdapter('openai', async ({ signal }) => {
      // Block forever unless aborted.
      await new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
      return 'should-never-resolve';
    });
    const anthropic = makeAdapter('anthropic', vi.fn(async () => 'fast-anthropic'));
    const groq = makeAdapter('groq', vi.fn(async () => 'never-called'));

    const result = await generateTextWithFallback({
      prompt: 'hi',
      adapters: [openai, anthropic, groq],
      backoffBaseMs: 1,
      maxRetriesPerProvider: 0,
      timeoutMs: 25,
    });

    expect(result.providerUsed).toBe('anthropic');
    expect(result.text).toBe('fast-anthropic');
  });
});
