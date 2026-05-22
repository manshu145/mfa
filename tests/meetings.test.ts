import { describe, expect, it, vi } from 'vitest';

import {
  buildMeetingExtractPrompt,
  meetingSummarySchema,
  parseMeetingExtract,
  runMeetingExtract,
  stripFences,
  MeetingExtractParseError,
} from '@/src/lib/ai/meeting-extract';
import type { ProviderAdapter } from '@/src/lib/ai/providers';

const FIXTURE_TITLE = 'Q3 planning sync';
const FIXTURE_TRANSCRIPT = [
  'Alice: Welcome everyone. We need a draft of the Q3 OKRs by Friday.',
  'Bob: I can take a first pass. I will share with Alice on Wednesday.',
  'Alice: Thanks. Carol, can you book the all-hands room for Friday?',
  'Carol: Will do. I will also send out the agenda by Thursday end of day.',
].join('\n');
const FIXTURE_ATTENDEES = ['Alice', 'Bob', 'Carol'];

function adapter(name: ProviderAdapter['name'], text: string): ProviderAdapter {
  return { name, generateText: vi.fn(async () => text) };
}

function failingAdapter(name: ProviderAdapter['name']): ProviderAdapter {
  return {
    name,
    generateText: vi.fn(async () => {
      throw new Error('not configured for tests');
    }),
  };
}

describe('buildMeetingExtractPrompt', () => {
  it('produces a deterministic snapshot for a fixture transcript', () => {
    const built = buildMeetingExtractPrompt({
      title: FIXTURE_TITLE,
      transcript: FIXTURE_TRANSCRIPT,
      attendees: FIXTURE_ATTENDEES,
    });
    expect(built).toMatchInlineSnapshot(`
      {
        "prompt": "Meeting title: Q3 planning sync
      Known attendees: Alice, Bob, Carol

      Transcript:
      Alice: Welcome everyone. We need a draft of the Q3 OKRs by Friday.
      Bob: I can take a first pass. I will share with Alice on Wednesday.
      Alice: Thanks. Carol, can you book the all-hands room for Friday?
      Carol: Will do. I will also send out the agenda by Thursday end of day.

      Respond with the JSON object now.",
        "system": "You are an expert meeting summariser and action-item extractor. Read the transcript and respond with exactly one JSON object, no prose, no Markdown fences, matching this TypeScript shape: { "summary": string, "actionItems": Array<{ "title": string, "description": string, "assigneeHint": string | null, "dueDateHint": string | null }> }. Rules: never invent attendees, decisions, or action items not present in the transcript. Use imperative titles ("Send draft to Maya"). Keep descriptions to one sentence. If you cannot identify any action items, return an empty array. If the transcript is empty, set summary to "(no transcript)" and actionItems to [].",
      }
    `);
  });

  it('omits the attendees line when none are supplied and handles empty transcripts', () => {
    const built = buildMeetingExtractPrompt({ title: 'Standup', transcript: '' });
    expect(built.prompt).not.toContain('Known attendees:');
    expect(built.prompt).toContain('Transcript:\n(empty)');
  });
});

describe('stripFences', () => {
  it('removes ```json fences', () => {
    expect(stripFences('```json\n{"summary":"hi","actionItems":[]}\n```')).toBe(
      '{"summary":"hi","actionItems":[]}',
    );
  });
  it('removes plain ``` fences', () => {
    expect(stripFences('```\n{"a":1}\n```')).toBe('{"a":1}');
  });
  it('returns the input unchanged when no fences are present', () => {
    expect(stripFences('  {"a":1}  ')).toBe('{"a":1}');
  });
});

describe('meetingSummarySchema', () => {
  it('accepts a well-formed payload and applies defaults for optional fields', () => {
    const parsed = meetingSummarySchema.parse({
      summary: 'Recap of Q3 planning.',
      actionItems: [
        {
          title: 'Draft OKRs',
          description: 'Bob drafts and shares with Alice on Wednesday.',
        },
      ],
    });
    expect(parsed.summary).toBe('Recap of Q3 planning.');
    expect(parsed.actionItems).toHaveLength(1);
    expect(parsed.actionItems[0].assigneeHint).toBeUndefined();
    expect(parsed.actionItems[0].description).toBe(
      'Bob drafts and shares with Alice on Wednesday.',
    );
  });

  it('rejects payloads missing the summary field', () => {
    const result = meetingSummarySchema.safeParse({ actionItems: [] });
    expect(result.success).toBe(false);
  });

  it('rejects action items with empty titles', () => {
    const result = meetingSummarySchema.safeParse({
      summary: 'ok',
      actionItems: [{ title: '' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects entirely non-object responses', () => {
    expect(meetingSummarySchema.safeParse('hi').success).toBe(false);
    expect(meetingSummarySchema.safeParse(['a', 'b']).success).toBe(false);
    expect(meetingSummarySchema.safeParse(null).success).toBe(false);
  });
});

describe('parseMeetingExtract', () => {
  it('parses a fenced JSON response', () => {
    const raw = '```json\n{"summary":"hi","actionItems":[{"title":"A"}]}\n```';
    const parsed = parseMeetingExtract(raw);
    expect(parsed.summary).toBe('hi');
    expect(parsed.actionItems[0].title).toBe('A');
  });

  it('throws MeetingExtractParseError on invalid JSON', () => {
    expect(() => parseMeetingExtract('not json')).toThrow(MeetingExtractParseError);
  });

  it('throws MeetingExtractParseError when the schema rejects the payload', () => {
    expect(() => parseMeetingExtract('{"actionItems":[]}')).toThrow(MeetingExtractParseError);
  });
});

describe('runMeetingExtract (mocked providers)', () => {
  it('returns >=1 action item for the fixture transcript with a mocked OpenAI response', async () => {
    const mockResponse = JSON.stringify({
      summary:
        'Alice asked Bob for a Q3 OKR draft by Friday. Carol will book the room and send the agenda.',
      actionItems: [
        {
          title: 'Draft Q3 OKRs',
          description: 'Bob shares the first pass with Alice on Wednesday.',
          assigneeHint: 'Bob',
          dueDateHint: 'Wednesday',
        },
        {
          title: 'Book the all-hands room for Friday',
          description: 'Carol reserves the room for the Friday session.',
          assigneeHint: 'Carol',
          dueDateHint: 'Friday',
        },
        {
          title: 'Send Q3 agenda',
          description: 'Carol sends the agenda by Thursday end of day.',
          assigneeHint: 'Carol',
          dueDateHint: 'Thursday EOD',
        },
      ],
    });

    const { result, providerUsed, raw } = await runMeetingExtract({
      title: FIXTURE_TITLE,
      transcript: FIXTURE_TRANSCRIPT,
      attendees: FIXTURE_ATTENDEES,
      adapters: [
        adapter('openai', mockResponse),
        failingAdapter('anthropic'),
        failingAdapter('groq'),
      ],
      timeoutMs: 500,
    });

    expect(providerUsed).toBe('openai');
    expect(result.summary).toContain('Q3');
    expect(result.actionItems.length).toBeGreaterThanOrEqual(1);
    expect(result.actionItems[0].title.length).toBeGreaterThan(0);
    expect(raw).toBe(mockResponse);
  });

  it('falls through to Anthropic when OpenAI throws', async () => {
    const goodResponse = JSON.stringify({
      summary: 'Brief recap.',
      actionItems: [{ title: 'Send notes', description: 'Alice sends notes to Bob.' }],
    });

    const { result, providerUsed } = await runMeetingExtract({
      title: 'Standup',
      transcript: 'Alice: I will send notes to Bob.',
      adapters: [
        failingAdapter('openai'),
        adapter('anthropic', goodResponse),
        failingAdapter('groq'),
      ],
      timeoutMs: 500,
    });

    expect(providerUsed).toBe('anthropic');
    expect(result.actionItems[0].title).toBe('Send notes');
  });
});
