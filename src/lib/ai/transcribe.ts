import 'server-only';

import { DEFAULT_MODELS } from './providers';

export interface TranscribeOptions {
  /** Override model id. Default: 'whisper-1'. */
  model?: string;
  /** Optional language hint (ISO-639-1 code). */
  language?: string;
  /** Filename used in the multipart upload. */
  filename?: string;
  /** Falls back to Groq Whisper if OpenAI fails. Default: true. */
  enableGroqFallback?: boolean;
}

export interface TranscribeResult {
  text: string;
  providerUsed: 'openai' | 'groq';
}

/**
 * Whisper transcription with optional Groq fallback. Lazily constructs the
 * OpenAI / Groq SDK clients so the build never reaches their constructors
 * with a missing key.
 */
export async function transcribeAudio(
  audio: Blob | File | ArrayBuffer | Uint8Array,
  opts: TranscribeOptions = {},
): Promise<TranscribeResult> {
  const filename = opts.filename ?? 'audio.webm';
  const blob = toFile(audio, filename);

  // Primary: OpenAI Whisper via the official `openai` SDK.
  if (process.env.OPENAI_API_KEY) {
    try {
      const OpenAI = (await import('openai')).default;
      const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      const result = await client.audio.transcriptions.create({
        file: blob,
        model: opts.model ?? DEFAULT_MODELS.openai.transcription,
        language: opts.language,
      });
      return { text: result.text, providerUsed: 'openai' };
    } catch (err) {
      if (opts.enableGroqFallback === false) throw err;
      // fall through to Groq
    }
  }

  // Fallback: Groq Whisper. Groq exposes an OpenAI-compatible audio endpoint.
  if (process.env.GROQ_API_KEY) {
    const OpenAI = (await import('openai')).default;
    const client = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: 'https://api.groq.com/openai/v1',
    });
    const result = await client.audio.transcriptions.create({
      file: blob,
      model: opts.model ?? DEFAULT_MODELS.groq.transcription,
      language: opts.language,
    });
    return { text: result.text, providerUsed: 'groq' };
  }

  throw new Error(
    'No transcription provider available. Set OPENAI_API_KEY or GROQ_API_KEY.',
  );
}

function toFile(input: Blob | File | ArrayBuffer | Uint8Array, filename: string): File {
  if (typeof File !== 'undefined' && input instanceof File) {
    return input;
  }
  if (input instanceof Blob) {
    return new File([input], filename, { type: input.type || 'audio/webm' });
  }
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return new File([bytes as BlobPart], filename, { type: 'audio/webm' });
}
