import {
  getDefaultAdapters,
  type ProviderAdapter,
  type ProviderInvocation,
  type ProviderName,
} from './providers';

export interface FallbackAttempt {
  provider: ProviderName;
  attempt: number;
  error: string;
}

export interface GenerateTextWithFallbackInput extends ProviderInvocation {
  /** Override provider order. Default: ['openai', 'anthropic', 'groq']. */
  providers?: ProviderName[];
  /** Per-provider hard timeout in milliseconds. Default: 8000. */
  timeoutMs?: number;
  /** Max retries (in addition to the first attempt) per provider. Default: 2. */
  maxRetriesPerProvider?: number;
  /** Base backoff in milliseconds; exponential. Default: 250. */
  backoffBaseMs?: number;
  /** Inject custom adapters (used by tests). */
  adapters?: ProviderAdapter[];
}

export interface GenerateTextWithFallbackResult {
  text: string;
  providerUsed: ProviderName;
  attempts: FallbackAttempt[];
}

/**
 * Thrown when every provider in the chain fails. Carries the per-attempt
 * error log so callers can surface a useful message.
 */
export class AIUnavailableError extends Error {
  attempts: FallbackAttempt[];

  constructor(attempts: FallbackAttempt[]) {
    super(
      `All AI providers failed (${attempts.length} attempts): ${attempts
        .map((a) => `${a.provider}#${a.attempt}: ${a.error}`)
        .join('; ')}`,
    );
    this.name = 'AIUnavailableError';
    this.attempts = attempts;
  }
}

const DEFAULT_ORDER: ProviderName[] = ['openai', 'anthropic', 'groq'];

/**
 * Errors that should trigger a same-provider retry rather than an immediate
 * fallthrough to the next provider. These are the classic "transient" cases:
 * 429 rate-limit, 5xx, network errors, timeouts.
 */
function isRetryableError(err: unknown): boolean {
  if (!err) return false;
  const e = err as {
    status?: number;
    statusCode?: number;
    code?: string;
    name?: string;
    message?: string;
  };
  const status = e.status ?? e.statusCode;
  if (typeof status === 'number') {
    if (status === 429) return true;
    if (status >= 500 && status < 600) return true;
  }
  const name = e.name ?? '';
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const code = e.code ?? '';
  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN'
  ) {
    return true;
  }
  const msg = (e.message ?? '').toLowerCase();
  if (msg.includes('timeout') || msg.includes('econn') || msg.includes('rate limit')) {
    return true;
  }
  return false;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const t = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const cleanup = () => {
      clearTimeout(t);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort);
  });
}

async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Try each provider in order, retrying retryable errors with exponential
 * backoff and falling through on permanent errors or exhausted retries.
 */
export async function generateTextWithFallback(
  input: GenerateTextWithFallbackInput,
): Promise<GenerateTextWithFallbackResult> {
  const order = input.providers ?? DEFAULT_ORDER;
  const adapters = input.adapters ?? getDefaultAdapters();
  const adapterMap = new Map(adapters.map((a) => [a.name, a]));
  const timeoutMs = input.timeoutMs ?? 8000;
  const maxRetries = input.maxRetriesPerProvider ?? 2;
  const backoffBaseMs = input.backoffBaseMs ?? 250;

  const attempts: FallbackAttempt[] = [];

  for (const provider of order) {
    const adapter = adapterMap.get(provider);
    if (!adapter) {
      attempts.push({ provider, attempt: 0, error: 'no adapter registered' });
      continue;
    }
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const text = await withTimeout(
          (signal) =>
            adapter.generateText({
              system: input.system,
              prompt: input.prompt,
              maxTokens: input.maxTokens,
              temperature: input.temperature,
              signal,
            }),
          timeoutMs,
          input.signal,
        );
        return {
          text,
          providerUsed: provider,
          attempts: [...attempts, { provider, attempt, error: 'ok' }],
        };
      } catch (err) {
        attempts.push({ provider, attempt, error: errorMessage(err) });
        if (!isRetryableError(err) || attempt === maxRetries) {
          break;
        }
        const delay = backoffBaseMs * 2 ** attempt;
        try {
          await sleep(delay, input.signal);
        } catch {
          throw new AIUnavailableError(attempts);
        }
      }
    }
  }

  throw new AIUnavailableError(attempts);
}
