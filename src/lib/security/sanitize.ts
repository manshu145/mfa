import DOMPurify from 'isomorphic-dompurify';

/**
 * Default allowlist for user-pasted HTML or markdown that we render. Strips
 * scripts, styles, iframes, and event handlers; keeps the formatting tags
 * markdown commonly emits.
 */
const ALLOWED_TAGS = [
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'li',
  'ol',
  'p',
  'pre',
  'span',
  'strong',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
];

const ALLOWED_ATTR = ['href', 'title', 'target', 'rel', 'class'];

export interface SanitizeOptions {
  /** Override the allowed tag list. */
  allowedTags?: string[];
  /** Override the allowed attribute list. */
  allowedAttr?: string[];
}

export function sanitizeHtml(input: string, opts: SanitizeOptions = {}): string {
  return DOMPurify.sanitize(input, {
    ALLOWED_TAGS: opts.allowedTags ?? ALLOWED_TAGS,
    ALLOWED_ATTR: opts.allowedAttr ?? ALLOWED_ATTR,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
  });
}

/**
 * Plain-text sanitizer: strips ALL HTML, returning only the textContent.
 * Useful for inputs that should never include markup (titles, names, etc.).
 */
export function sanitizeText(input: string): string {
  return DOMPurify.sanitize(input, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
}
