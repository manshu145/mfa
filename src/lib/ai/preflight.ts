import 'server-only';

import { generateText } from 'ai';

import {
  DEFAULT_MODELS,
  getAnthropic,
  getOpenAI,
  type ProviderName,
} from './providers';

/**
 * Tiny non-streaming reachability ping used immediately before
 * `streamText()` in the chat route. The Vercel AI SDK's `streamText`
 * does not throw synchronously for provider 5xx / auth / network
 * errors: the SDK writes those into the data stream and closes it,
 * so a try/catch around the stream call cannot drive the
 * OpenAI -> Anthropic -> Groq fallback. By doing a 1-token
 * `generateText` call first we surface those failures synchronously
 * and the caller can fall through cleanly. The cost is one extra
 * round-trip per chat request to the chosen provider; the benefit
 * is a meaningful slice of "provider configured but currently
 * unreachable" cases that previously yielded a truncated stream.
 *
 * The ping uses an explicit short timeout so a slow provider does
 * not hold the entire chat request hostage. If the ping times out
 * we treat that as "unreachable" and fall through.
 *
 * NOTE: Mid-stream provider failures (5xx after the first byte
 * commits) are still not recoverable. That requires either a
 * multiplexed data stream or a non-streaming retry that synthesises
 * a stream, which is out of scope for this iteration.
 */
export interface PingOptions {
  timeoutMs?: number;
}

export async function pingProvider(
  name: ProviderName,
  opts: PingOptions = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const timeoutMs = opts.timeoutMs ?? 2_500;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (name === 'openai') {
      await generateText({
        model: getOpenAI()(DEFAULT_MODELS.openai.chat),
        prompt: 'ping',
        maxTokens: 1,
        temperature: 0,
        abortSignal: controller.signal,
      });
      return { ok: true };
    }
    if (name === 'anthropic') {
      await generateText({
        model: getAnthropic()(DEFAULT_MODELS.anthropic.chat),
        prompt: 'ping',
        maxTokens: 1,
        temperature: 0,
        abortSignal: controller.signal,
      });
      return { ok: true };
    }
    return { ok: false, error: `unknown provider: ${name}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
