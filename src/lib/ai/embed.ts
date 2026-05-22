import 'server-only';

import { getOpenAI, DEFAULT_MODELS } from './providers';

export interface EmbedOptions {
  /** Override embedding model. Default: text-embedding-3-small (1536 dims). */
  model?: string;
  /** Per-attempt timeout in ms. Default: 15_000. */
  timeoutMs?: number;
  /** Max retries per attempt on transient errors. Default: 2. */
  maxRetries?: number;
}

/**
 * Embed a single text. Groq has no embedding API and Anthropic does not ship a
 * production embedding endpoint, so this function only retries OpenAI on
 * transient errors. We keep the same retry/backoff/timeout shape as the
 * fallback chooser so callers see consistent error semantics.
 */
export async function embedText(input: string, opts: EmbedOptions = {}): Promise<number[]> {
  const { embedMany } = await import('ai');
  const model = opts.model ?? DEFAULT_MODELS.openai.embedding;
  const maxRetries = opts.maxRetries ?? 2;
  const timeoutMs = opts.timeoutMs ?? 15_000;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await embedMany({
        model: getOpenAI().embedding(model),
        values: [input],
        abortSignal: controller.signal,
      });
      const first = result.embeddings[0];
      if (!first) {
        throw new Error('Embedding response did not contain a vector.');
      }
      return first;
    } catch (err) {
      lastErr = err;
      if (attempt === maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Embedding failed.');
}

/**
 * Batch embed. Same retry semantics as embedText but with a single network
 * round trip per attempt.
 */
export async function embedTexts(values: string[], opts: EmbedOptions = {}): Promise<number[][]> {
  if (values.length === 0) return [];
  const { embedMany } = await import('ai');
  const model = opts.model ?? DEFAULT_MODELS.openai.embedding;
  const maxRetries = opts.maxRetries ?? 2;
  const timeoutMs = opts.timeoutMs ?? 30_000;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await embedMany({
        model: getOpenAI().embedding(model),
        values,
        abortSignal: controller.signal,
      });
      return result.embeddings;
    } catch (err) {
      lastErr = err;
      if (attempt === maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Embedding failed.');
}
