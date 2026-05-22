import { describe, expect, it } from 'vitest';

import { parseSafeRedirect } from '@/src/lib/security/redirect';

describe('parseSafeRedirect', () => {
  const fb = '/dashboard';

  it('returns the fallback for null/undefined/empty', () => {
    expect(parseSafeRedirect(null, fb)).toBe(fb);
    expect(parseSafeRedirect(undefined, fb)).toBe(fb);
    expect(parseSafeRedirect('', fb)).toBe(fb);
  });

  it('accepts plain same-origin paths', () => {
    expect(parseSafeRedirect('/dashboard', fb)).toBe('/dashboard');
    expect(parseSafeRedirect('/meetings/abc-123', fb)).toBe('/meetings/abc-123');
    expect(parseSafeRedirect('/', fb)).toBe('/');
  });

  it('accepts paths with query strings and hash fragments', () => {
    expect(parseSafeRedirect('/projects?archived=1', fb)).toBe('/projects?archived=1');
    expect(parseSafeRedirect('/docs?q=foo&page=2#section-3', fb)).toBe(
      '/docs?q=foo&page=2#section-3',
    );
  });

  it('refuses protocol-relative redirects', () => {
    // The classic open-redirect input. Browsers normalise //evil.com to
    // https://evil.com when concatenated with an HTTPS origin.
    expect(parseSafeRedirect('//evil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('//evil.com/path', fb)).toBe(fb);
  });

  it('refuses backslash tricks', () => {
    expect(parseSafeRedirect('/\\evil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('/\\\\evil.com', fb)).toBe(fb);
  });

  it('refuses URL-encoded slash and backslash prefixes', () => {
    expect(parseSafeRedirect('/%2Fevil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('/%5Cevil.com', fb)).toBe(fb);
  });

  it('refuses URL-encoded slash and backslash prefixes case-insensitively', () => {
    // Browsers treat `%2f` and `%2F` as the same byte, so the
    // open-redirect check has to be case-insensitive on the encoded
    // form. Same for `%5c` / `%5C`. v2 review #7.
    expect(parseSafeRedirect('/%2fevil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('/%5cevil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('/%2Fevil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('/%5Cevil.com', fb)).toBe(fb);
    // Mixed-case shouldn't sneak through either.
    expect(parseSafeRedirect('/%2fEvil.com', fb)).toBe(fb);
  });

  it('refuses absolute URLs and non-http schemes', () => {
    expect(parseSafeRedirect('https://evil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('http://evil.com', fb)).toBe(fb);
    expect(parseSafeRedirect('javascript:alert(1)', fb)).toBe(fb);
    expect(parseSafeRedirect('data:text/html,<script>', fb)).toBe(fb);
  });

  it('refuses control characters and whitespace', () => {
    expect(parseSafeRedirect('/path\nfoo', fb)).toBe(fb);
    expect(parseSafeRedirect('/path with space', fb)).toBe(fb);
    expect(parseSafeRedirect('/path\u0000', fb)).toBe(fb);
  });

  it('refuses inputs that do not start with a slash', () => {
    expect(parseSafeRedirect('dashboard', fb)).toBe(fb);
    expect(parseSafeRedirect('?next=foo', fb)).toBe(fb);
    expect(parseSafeRedirect('javascript:alert(1)', fb)).toBe(fb);
  });
});
