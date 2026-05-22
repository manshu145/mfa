/**
 * Audio file acceptance check, exported as a pure helper so the unit
 * tests can pin the matrix without spinning up FormData.
 *
 * Two acceptance paths:
 *   1. The browser supplied a `file.type` we explicitly support.
 *   2. The browser supplied no `file.type` (empty string) AND the
 *      filename ends in a recognised extension.
 *
 * Anything else (unknown MIME, empty MIME with unknown extension,
 * over-size) is rejected. The original implementation had a
 * `file.type && !ALLOWED.has(file.type)` short-circuit that fell open
 * when MIME was empty and accepted any binary up to 25 MB.
 */

export const ALLOWED_AUDIO_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);

export const ALLOWED_AUDIO_EXTS = new Set(['mp3', 'm4a', 'mp4', 'wav', 'webm', 'mpeg']);

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot === -1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export type AudioCheckResult =
  | { ok: true }
  | { ok: false; reason: 'too-large' | 'unsupported' };

export function checkAudioUpload(input: {
  size: number;
  type: string;
  name: string;
}): AudioCheckResult {
  if (input.size > MAX_AUDIO_BYTES) return { ok: false, reason: 'too-large' };
  const mimeOk = !!input.type && ALLOWED_AUDIO_TYPES.has(input.type);
  const extOk =
    !input.type && ALLOWED_AUDIO_EXTS.has(fileExtension(input.name));
  if (!mimeOk && !extOk) return { ok: false, reason: 'unsupported' };
  return { ok: true };
}
