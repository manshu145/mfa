import { describe, expect, it } from 'vitest';

import { sanitizeHtml, sanitizeText } from '@/src/lib/security/sanitize';

describe('sanitizeHtml', () => {
  it('strips <script> tags', () => {
    const out = sanitizeHtml('<p>hello</p><script>alert("xss")</script>');
    expect(out.toLowerCase()).not.toContain('<script');
    expect(out.toLowerCase()).not.toContain('alert');
    expect(out).toContain('<p>hello</p>');
  });

  it('strips inline event handlers', () => {
    const out = sanitizeHtml('<a href="https://example.com" onclick="hack()">x</a>');
    expect(out.toLowerCase()).not.toContain('onclick');
    expect(out).toContain('href="https://example.com"');
  });

  it('keeps safe markdown-like formatting', () => {
    const html =
      '<h1>Title</h1><p><strong>bold</strong> and <em>italic</em></p><ul><li>one</li></ul>';
    const out = sanitizeHtml(html);
    expect(out).toContain('<h1>Title</h1>');
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('<em>italic</em>');
    expect(out).toContain('<li>one</li>');
  });
});

describe('sanitizeText', () => {
  it('strips all tags', () => {
    expect(sanitizeText('<b>hi</b><script>boom()</script>')).not.toContain('<');
    expect(sanitizeText('<b>hi</b>')).toContain('hi');
  });
});
