import { z } from 'zod';

import { generateTextWithFallback } from './fallback';
import type { ProviderAdapter } from './providers';

/**
 * Zod schema describing the structured object the summariser must return.
 * We coerce missing fields to safe defaults, but reject anything that does
 * not at least name a `summary` and an array of action items.
 */
export const meetingSummarySchema = z.object({
  summary: z.string().min(1, 'summary is required'),
  actionItems: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        description: z.string().max(2_000).optional().default(''),
        assigneeHint: z.string().max(200).nullable().optional(),
        dueDateHint: z.string().max(64).nullable().optional(),
      }),
    )
    .default([]),
});

export type MeetingSummaryResult = z.infer<typeof meetingSummarySchema>;

export interface BuildMeetingExtractPromptInput {
  title: string;
  transcript: string;
  attendees?: string[];
}

/**
 * Builds the combined "summarise + extract action items" prompt. Returning
 * a single JSON object keeps the round-trip count to one and lets us
 * validate everything with one Zod parse.
 *
 * The prompt is intentionally deterministic: callers pass `temperature: 0`
 * to the underlying provider so the snapshot test in tests/meetings.test.ts
 * is stable.
 */
export function buildMeetingExtractPrompt(input: BuildMeetingExtractPromptInput): {
  system: string;
  prompt: string;
} {
  const system = [
    'You are an expert meeting summariser and action-item extractor.',
    'Read the transcript and respond with exactly one JSON object, no prose,',
    'no Markdown fences, matching this TypeScript shape:',
    '{ "summary": string, "actionItems": Array<{ "title": string, "description": string,',
    '"assigneeHint": string | null, "dueDateHint": string | null }> }.',
    'Rules: never invent attendees, decisions, or action items not present in the transcript.',
    'Use imperative titles ("Send draft to Maya"). Keep descriptions to one sentence.',
    'If you cannot identify any action items, return an empty array. If the transcript is',
    'empty, set summary to "(no transcript)" and actionItems to [].',
  ].join(' ');
  const prompt = [
    `Meeting title: ${input.title}`,
    input.attendees && input.attendees.length > 0
      ? `Known attendees: ${input.attendees.join(', ')}`
      : null,
    '',
    'Transcript:',
    input.transcript.length > 0 ? input.transcript : '(empty)',
    '',
    'Respond with the JSON object now.',
  ]
    .filter((x): x is string => x !== null)
    .join('\n');
  return { system, prompt };
}

/**
 * Strips Markdown code fences from an LLM response so JSON.parse will
 * succeed even when the model ignores instructions about raw output.
 */
export function stripFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

export class MeetingExtractParseError extends Error {
  raw: string;
  constructor(message: string, raw: string) {
    super(message);
    this.name = 'MeetingExtractParseError';
    this.raw = raw;
  }
}

export function parseMeetingExtract(raw: string): MeetingSummaryResult {
  const cleaned = stripFences(raw);
  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch (err) {
    throw new MeetingExtractParseError(
      `AI response is not valid JSON: ${(err as Error).message}`,
      raw,
    );
  }
  const parsed = meetingSummarySchema.safeParse(json);
  if (!parsed.success) {
    throw new MeetingExtractParseError(
      `AI response failed schema validation: ${parsed.error.message}`,
      raw,
    );
  }
  return parsed.data;
}

export interface RunMeetingExtractInput extends BuildMeetingExtractPromptInput {
  /** Inject mock adapters in tests. */
  adapters?: ProviderAdapter[];
  /** Hard timeout per provider attempt (ms). */
  timeoutMs?: number;
}

/**
 * High-level: build the prompt, hit the fallback chain at temperature 0,
 * Zod-validate the response, return the structured object.
 */
export async function runMeetingExtract(
  input: RunMeetingExtractInput,
): Promise<{ result: MeetingSummaryResult; providerUsed: string; raw: string }> {
  const { system, prompt } = buildMeetingExtractPrompt(input);
  const { text, providerUsed } = await generateTextWithFallback({
    system,
    prompt,
    temperature: 0,
    maxTokens: 2_000,
    adapters: input.adapters,
    timeoutMs: input.timeoutMs,
  });
  const result = parseMeetingExtract(text);
  return { result, providerUsed, raw: text };
}
