/**
 * Same-origin redirect-target parser. Used by `/auth/callback` to validate
 * the `next` query parameter so a crafted link cannot send the user
 * off-site after sign-in.
 *
 * Rules (must all pass):
 *  1. Must start with a single `/` (we explicitly reject protocol-relative
 *     `//host` and backslash-prefixed `/\\host` shapes that browsers
 *     normalise to absolute URLs).
 *  2. Must contain only the safe character set
 *     `[A-Za-z0-9_/\-?&=.%~:#]`. This deliberately allows query strings
 *     and hash fragments so deep-link redirects keep working.
 *  3. Must not contain control characters, whitespace, or backslashes.
 *
 * Unsafe inputs fall back to the supplied default (typically `/dashboard`).
 *
 * Exported as a pure function so the unit test can exercise the full
 * matrix without spinning up a Next.js request.
 */
export function parseSafeRedirect(
  raw: string | null | undefined,
  fallback: string,
): string {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  // Must start with exactly one slash.
  if (raw[0] !== '/') return fallback;
  // Reject protocol-relative (//host) and backslash-tricks (/\\host),
  // including the URL-encoded variants browsers normalise. Encoded
  // checks are case-insensitive: `%2f` and `%2F` are the same byte to
  // the browser, and the same goes for `%5c` / `%5C`.
  const head = raw.slice(0, 4).toLowerCase();
  if (raw.startsWith('//') || raw.startsWith('/\\') || head === '/%2f' || head === '/%5c') {
    return fallback;
  }
  // No control characters, no whitespace, no backslashes anywhere.
  if (/[\u0000-\u001f\s\\]/.test(raw)) return fallback;
  // Allowlist of characters that may appear in a path/query/hash.
  if (!/^\/[A-Za-z0-9_\-/?&=.%~:#]*$/.test(raw)) return fallback;
  return raw;
}
