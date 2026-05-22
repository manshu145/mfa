import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * pingProvider unit tests. The pre-flight reachability ping is the
 * synchronous-error capture point that lets the chat route fall through
 * from OpenAI to Anthropic to Groq cleanly when a configured provider
 * is unreachable. We mock the `ai` SDK's `generateText` so the test
 * doesn't need network or API keys, then assert:
 *  - happy path resolves with { ok: true }
 *  - thrown error resolves with { ok: false, error }
 *  - timeout cancels the call via AbortSignal and resolves with { ok: false }
 *  - unknown provider name resolves with { ok: false }
 */

const state = vi.hoisted(() => ({
  generateTextImpl: undefined as
    | ((args: { abortSignal?: AbortSignal }) => Promise<{ text: string }>)
    | undefined,
}));

vi.mock('ai', () => ({
  generateText: vi.fn(async (args: { abortSignal?: AbortSignal }) => {
    if (!state.generateTextImpl) throw new Error('not configured');
    return state.generateTextImpl(args);
  }),
}));

// Provider client constructors are gated behind API keys at module import
// time; the test stubs them so pingProvider can build a model handle.
vi.mock('@/src/lib/ai/providers', () => ({
  DEFAULT_MODELS: {
    openai: { chat: 'gpt-stub' },
    anthropic: { chat: 'claude-stub' },
    groq: { chat: 'llama-stub' },
  },
  getOpenAI: vi.fn(() => () => ({ id: 'openai-model' })),
  getAnthropic: vi.fn(() => () => ({ id: 'anthropic-model' })),
}));

import { pingProvider } from '@/src/lib/ai/preflight';

beforeEach(() => {
  state.generateTextImpl = undefined;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('pingProvider', () => {
  it('returns ok=true for openai when generateText resolves', async () => {
    state.generateTextImpl = async () => ({ text: 'pong' });
    const r = await pingProvider('openai');
    expect(r.ok).toBe(true);
  });

  it('returns ok=true for anthropic when generateText resolves', async () => {
    state.generateTextImpl = async () => ({ text: 'pong' });
    const r = await pingProvider('anthropic');
    expect(r.ok).toBe(true);
  });

  it('returns ok=false with the provider error message on rejection', async () => {
    state.generateTextImpl = async () => {
      throw new Error('upstream 503');
    };
    const r = await pingProvider('openai');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/upstream 503/);
  });

  it('returns ok=false when the ping aborts via timeout', async () => {
    // Resolve only when the abort signal fires; this lets us test the
    // abort path without sleeping the test for the full 2.5s default.
    state.generateTextImpl = ({ abortSignal }) =>
      new Promise((resolve, reject) => {
        if (!abortSignal) return resolve({ text: 'ok' });
        if (abortSignal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
        abortSignal.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
    const r = await pingProvider('openai', { timeoutMs: 5 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBeTruthy();
  });

  it('returns ok=false for an unknown provider name (groq is not stream-eligible)', async () => {
    const r = await pingProvider('groq');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/unknown provider/);
  });
});
