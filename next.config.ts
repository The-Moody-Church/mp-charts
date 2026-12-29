import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // Required for Docker deployment
  cacheComponents: true, // Enables Cache Components (PPR + 'use cache' directive)
  // N14 (upstream MPNext 9904f67): no `X-Powered-By: Next.js` header.
  poweredByHeader: false,
  // N14: every <Image> passes `unoptimized`, so the optimizer is unused. With
  // this set, /_next/image answers 404 before any pattern match: the endpoint is
  // excluded from the proxy, so it was unauthenticated, and it was the only
  // runtime path into Next's vendored picomatch (GHSA-fc5q-39xc-vjpf).
  images: { unoptimized: true },
  // N14: `next dev` logs Server Function arguments by default (free-text notes,
  // search terms), and dev points at production MP. Off everywhere.
  logging: { serverFunctions: false },
  experimental: {
    serverActions: {
      bodySizeLimit: '20mb', // Match the 20 MB file upload limit in processing-utils.ts
    },
  },
  cacheHandlers: {
    // Custom handler that properly supports stale-while-revalidate.
    // The default in-memory handler ignores cacheLife({ stale }) and expires
    // entries at revalidate time (6h), causing cold cache misses. This handler
    // serves stale data instantly while revalidating in the background.
    default: require.resolve('./cache-handler.js'),
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          // F14: isolate our browsing context and same-origin resources. COOP
          // costs nothing here: every link and window opened in a new tab sets
          // `noopener`, and sign-in and sign-out are full-page redirects (no
          // popup, no `window.opener`). COEP is intentionally left unset to
          // avoid breaking cross-origin MP file embeds.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
