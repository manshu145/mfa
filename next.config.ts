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
  return { https: 'https://*.supabase.co', wss: 'wss://*.supabase.co' };
}

/**
 * Builds the Content-Security-Policy header value. Directives are
 * comment-annotated one-per-line so the rationale lives next to the rule.
 *
 * Notes:
 *  - `script-src` allows `'unsafe-eval'` ONLY in development because Next's
 *    dev server uses eval for HMR. Production drops it.
 *  - `style-src` allows `'unsafe-inline'` because Tailwind v4 + shadcn/ui
 *    inject inline `<style>` for CSS variables and animations. Removing
 *    `'unsafe-inline'` here breaks the design system.
 *  - `connect-src` includes both `https://` and `wss://` Supabase origins
 *    so the JS client and Realtime websocket both pass; `https://api.*`
 *    entries cover the three AI providers we call from the server (and,
 *    in the future, possibly from the browser via the AI SDK).
 *  - `frame-ancestors 'none'` is the modern equivalent of X-Frame-Options
 *    DENY; we set both for older agents.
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
    // Scripts: same-origin. `'unsafe-eval'` allowed in dev only for HMR.
    `script-src 'self'${isDev ? " 'unsafe-eval'" : ''}`,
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
