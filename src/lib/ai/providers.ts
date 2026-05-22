import 'server-only';

import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGroq } from '@ai-sdk/groq';

export type ProviderName = 'openai' | 'anthropic' | 'groq';

/**
 * Lazy provider clients. We construct on first use so missing API keys do not
 * crash `pnpm build` when the module is statically analysed. Each accessor
 * throws a clear error if its key is unset at request time.
 */

let openaiClient: ReturnType<typeof createOpenAI> | null = null;
let anthropicClient: ReturnType<typeof createAnthropic> | null = null;
let groqClient: ReturnType<typeof createGroq> | null = null;

export function getOpenAI() {
  if (openaiClient) return openaiClient;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set.');
  }
  openaiClient = createOpenAI({ apiKey });
  return openaiClient;
}

export function getAnthropic() {
  if (anthropicClient) return anthropicClient;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not set.');
  }
  anthropicClient = createAnthropic({ apiKey });
  return anthropicClient;
}

export function getGroq() {
  if (groqClient) return groqClient;
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not set.');
  }
  groqClient = createGroq({ apiKey });
  return groqClient;
}

/**
 * Default model id per provider per task type. Centralised so callers do not
 * pick model strings inline. These strings are intentional defaults and can
 * be overridden per call.
 */
export const DEFAULT_MODELS = {
  openai: {
    chat: 'gpt-4o-mini',
    summarisation: 'gpt-4o-mini',
    embedding: 'text-embedding-3-small',
    transcription: 'whisper-1',
  },
  anthropic: {
    chat: 'claude-3-5-sonnet-latest',
    summarisation: 'claude-3-5-sonnet-latest',
  },
  groq: {
    chat: 'llama-3.3-70b-versatile',
    summarisation: 'llama-3.3-70b-versatile',
    transcription: 'whisper-large-v3',
  },
} as const;

/**
 * Adapter type used by the fallback chooser. Tests substitute mock adapters.
 */
export interface ProviderAdapter {
  name: ProviderName;
  generateText: (input: ProviderInvocation) => Promise<string>;
}

export interface ProviderInvocation {
  system?: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export function getDefaultAdapters(): ProviderAdapter[] {
  return [
    {
      name: 'openai',
      generateText: async ({ system, prompt, maxTokens, temperature, signal }) => {
        const { generateText } = await import('ai');
        const result = await generateText({
          model: getOpenAI()(DEFAULT_MODELS.openai.chat),
          system,
          prompt,
          maxTokens,
          temperature,
          abortSignal: signal,
        });
        return result.text;
      },
    },
    {
      name: 'anthropic',
      generateText: async ({ system, prompt, maxTokens, temperature, signal }) => {
        const { generateText } = await import('ai');
        const result = await generateText({
          model: getAnthropic()(DEFAULT_MODELS.anthropic.chat),
          system,
          prompt,
          maxTokens,
          temperature,
          abortSignal: signal,
        });
        return result.text;
      },
    },
    {
      name: 'groq',
      generateText: async ({ system, prompt, maxTokens, temperature, signal }) => {
        const { generateText } = await import('ai');
        const result = await generateText({
          model: getGroq()(DEFAULT_MODELS.groq.chat),
          system,
          prompt,
          maxTokens,
          temperature,
          abortSignal: signal,
        });
        return result.text;
      },
    },
  ];
}
