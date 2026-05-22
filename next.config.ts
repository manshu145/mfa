import type { NextConfig } from 'next';

/**
 * Security headers and Content-Security-Policy for Memora.
 *
 * Each header is set globally on every route via the `headers()` hook below.
 * The CSP is composed in `buildContentSecurityPolicy()` so we can derive the
 * Supabase host from `NEXT_PUBLIC_SUPABASE_URL` at build time and fall back
 * to `*.supabase.co` when the env var is not set (sandbox / placeholder
 * builds).
 */

const isDev = process.env.NODE_ENV !== 'production';

/**
 * Resolves the Supabase HTTPS host (and the matching websocket host) from
 * `NEXT_PUBLIC_SUPABASE_URL`. Returns wildcard fallbacks when the env var
 * is missing or malformed so the build still produces a valid CSP.
 *
 * In production we treat an unset `NEXT_PUBLIC_SUPABASE_URL` as a
 * configuration error and throw so the build fails loudly. The
 * wildcard fallback only fires for sandbox / placeholder builds where
 * `SKIP_ENV_VALIDATION=1` is set.
 */
function supabaseHosts(): { https: string; wss: string } {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (raw) {
    try {
      const url = new URL(raw);
      // Realtime connects over wss to the same host; keep both explicit so
      // the directive is tight rather than wildcarded when we know the host.
      return { https: `https://${url.host}`, wss: `wss://${url.host}` };
    } catch {
      // fall through to the wildcard fallback below
    }
  }
  // Refuse to ship a permissive CSP wildcard in production. The
  // SKIP_ENV_VALIDATION=1 escape hatch keeps sandboxed/placeholder
  // builds working.
  if (process.env.NODE_ENV === 'production' && process.env.SKIP_ENV_VALIDATION !== '1') {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL is required in production to compose a tight CSP. ' +
        'Set the env var on Vercel or pass SKIP_ENV_VALIDATION=1 if you intentionally ' +
        'want the wildcard fallback (not recommended).',
    );
  }
  return { https: 'https://*.supabase.co', wss: 'wss://*.supabase.co' };
}

/**
 * Builds the Content-Security-Policy header value. Directives are
 * comment-annotated one-per-line so the rationale lives next to the rule.
 *
 * Notes:
 *  - `script-src` allows `'unsafe-inline'` because Next.js 15 emits
 *    inline `<script>` blocks for hydration data (e.g. self.__next_f.push)
 *    on every server-rendered page. Without `'unsafe-inline'` (or a
 *    per-request nonce) the browser refuses those inline scripts and the
 *    page never hydrates: routing and React state are dead even though
 *    the SSR HTML renders. The proper long-term fix is a nonce-based CSP
 *    composed in middleware (see TODO in src/middleware.ts) so we can
 *    drop `'unsafe-inline'` from script-src. We accept the trade-off
 *    here: `'unsafe-inline'` on script-src plus a tight `default-src`
 *    and `connect-src` is significantly safer than the previous
 *    configuration, which broke the app entirely.
 *  - `'unsafe-eval'` is only allowed in development for HMR.
 *  - `style-src` allows `'unsafe-inline'` because Tailwind v4 + shadcn/ui
 *    inject inline `<style>` for CSS variables and animations. Removing
 *    `'unsafe-inline'` here breaks the design system.
 *  - `connect-src` includes both `https://` and `wss://` Supabase origins
 *    so the JS client and Realtime websocket both pass; `https://api.*`
 *    entries cover the three AI providers we call from the server (and,
 *    in the future, possibly from the browser via the AI SDK).
 *  - `frame-ancestors 'none'` is the modern equivalent of X-Frame-Options
 *    DENY; we set both for older agents.
 *
 * TODO(security): switch to a per-request nonce CSP. Steps:
 *   1) Generate a random nonce in src/middleware.ts (`crypto.randomUUID()`
 *      stripped of dashes works) and forward it via the `x-nonce` request
 *      header.
 *   2) Set `Content-Security-Policy` on the response from middleware,
 *      replacing `'unsafe-inline'` with `'nonce-${nonce}' 'strict-dynamic'`.
 *   3) Remove the CSP directive from `headers()` here (static headers
 *      cannot carry the per-request nonce).
 *   4) For dev still allow `'unsafe-eval'`.
 */
function buildContentSecurityPolicy(): string {
  const { https: supabaseHttps, wss: supabaseWss } = supabaseHosts();
  const aiHosts = [
    'https://api.openai.com',
    'https://api.anthropic.com',
    'https://api.groq.com',
  ];

  const directives: string[] = [
    // Default fallback: only same-origin.
    `default-src 'self'`,
    // Scripts: same-origin + 'unsafe-inline' for Next.js hydration.
    // 'unsafe-eval' only in dev for HMR.
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
    // Styles: Tailwind v4 + shadcn require inline styles for CSS variables.
    `style-src 'self' 'unsafe-inline'`,
    // Images: same-origin, data: for inline avatars, blob: for previews,
    // and Supabase Storage for signed-URL renders.
    `img-src 'self' data: blob: ${supabaseHttps}`,
    // Fonts: same-origin and inline data: fonts.
    `font-src 'self' data:`,
    // Network: Supabase REST + Realtime (wss) + the three AI provider hosts.
    `connect-src 'self' ${supabaseHttps} ${supabaseWss} ${aiHosts.join(' ')}`,
    // Media: blob: for in-browser audio playback, Supabase Storage for signed URLs.
    `media-src 'self' blob: ${supabaseHttps}`,
    // Workers: same-origin and blob: (Next.js may emit blob workers in dev).
    `worker-src 'self' blob:`,
    // Frames: deny by default; we never embed third-party iframes.
    `frame-src 'self'`,
    // No plugins.
    `object-src 'none'`,
    // base-uri restricts <base> tag injection.
    `base-uri 'self'`,
    // Form targets must be same-origin.
    `form-action 'self'`,
    // Modern equivalent of X-Frame-Options DENY.
    `frame-ancestors 'none'`,
    // Upgrade plain HTTP fetches to HTTPS in production.
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ];

  return directives.join('; ');
}

const securityHeaders = [
  {
    // Content-Security-Policy: defence in depth against XSS and data exfiltration.
    key: 'Content-Security-Policy',
    value: buildContentSecurityPolicy(),
  },
  {
    // HSTS: pin HTTPS for 2 years, include subdomains, eligible for the preload list.
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    // X-Content-Type-Options: prevent MIME sniffing on assets.
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    // X-Frame-Options: keep older browsers from framing the app even though
    // CSP frame-ancestors already covers modern ones.
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    // Referrer-Policy: send origin only when crossing origins.
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    // Permissions-Policy: deny camera and geolocation; allow microphone on
    // same origin because the meeting recorder uses the Web Audio API.
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(self), geolocation=()',
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    serverActions: {
      bodySizeLimit: '50mb',
    },
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
