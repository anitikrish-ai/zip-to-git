/** @type {import('next').NextConfig} */
const cache = [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }];
module.exports = {
  reactStrictMode: true,
  compress: true,
  experimental: { optimizePackageImports: ['@zakisheriff/liquid-glass'] },
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/(.*)', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'Content-Security-Policy', value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",          // Next.js hydration scripts
          "style-src 'self' 'unsafe-inline'",           // React inline styles, liquid-glass
          "img-src 'self' data: https://avatars.githubusercontent.com",
          "font-src 'self' data:",
          "connect-src 'self' https://github-cloud.s3.amazonaws.com https://*.githubusercontent.com", // direct Git LFS uploads; if blocked, the app relays through its own server
          "worker-src 'self' blob:",                    // fflate unpacks zips in blob: workers
          "child-src 'self' blob:",                     // same, for older Safari
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self' https://github.com",
          "frame-ancestors 'none'",
        ].join('; ') },
      ] },
      { source: '/icon.svg', headers: cache },
      { source: '/manifest.webmanifest', headers: cache },
    ];
  },
};
