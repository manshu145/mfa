import { describe, expect, it } from 'vitest';

import {
  ALLOWED_AUDIO_EXTS,
  ALLOWED_AUDIO_TYPES,
  MAX_AUDIO_BYTES,
  checkAudioUpload,
  fileExtension,
} from '@/src/lib/security/audio-mime';

describe('fileExtension', () => {
  it('returns the lower-cased part after the last dot', () => {
    expect(fileExtension('Recording.M4A')).toBe('m4a');
    expect(fileExtension('archive.tar.gz')).toBe('gz');
  });
  it('returns "" for files with no extension', () => {
    expect(fileExtension('audio')).toBe('');
    expect(fileExtension('')).toBe('');
  });
});

describe('checkAudioUpload', () => {
  it('rejects oversize files even when the MIME is correct', () => {
    const r = checkAudioUpload({
      size: MAX_AUDIO_BYTES + 1,
      type: 'audio/mpeg',
      name: 'big.mp3',
    });
    expect(r).toEqual({ ok: false, reason: 'too-large' });
  });

  it('accepts every recognised MIME', () => {
    for (const m of ALLOWED_AUDIO_TYPES) {
      const r = checkAudioUpload({ size: 100, type: m, name: 'a.mp3' });
      expect(r.ok).toBe(true);
    }
  });

  it('REJECTS empty MIME with an unknown extension (no fall-open)', () => {
    // The original implementation short-circuited with
    // `else if (file.type && !ALLOWED.has(file.type))` which let any
    // `file.type === ''` upload through. Lock that behaviour out.
    const r = checkAudioUpload({ size: 100, type: '', name: 'binary.bin' });
    expect(r).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('REJECTS empty MIME with no extension', () => {
    const r = checkAudioUpload({ size: 100, type: '', name: 'noextension' });
    expect(r).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('accepts empty MIME with a recognised extension', () => {
    for (const ext of ALLOWED_AUDIO_EXTS) {
      const r = checkAudioUpload({ size: 100, type: '', name: `a.${ext}` });
      expect(r.ok).toBe(true);
    }
    // Case-insensitive on the extension.
    expect(checkAudioUpload({ size: 100, type: '', name: 'A.MP3' }).ok).toBe(true);
  });

  it('rejects a recognised extension when MIME is set but unrecognised', () => {
    // The MIME path takes precedence to avoid spoofing via filename.
    const r = checkAudioUpload({
      size: 100,
      type: 'application/octet-stream',
      name: 'malware.mp3',
    });
    expect(r).toEqual({ ok: false, reason: 'unsupported' });
  });
});
