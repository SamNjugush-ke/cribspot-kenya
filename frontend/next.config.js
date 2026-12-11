// Security headers (T-013). Enforced: nosniff, Referrer-Policy, Permissions-Policy and
// frame blocking. The full Content-Security-Policy runs in Report-Only first (GA and AdSense
// are allowed); it is enforced in a later step once the reports are clean.
const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');

const isProd = process.env.NODE_ENV === 'production';

// Local single-origin mode (W1-17, H-022): with NEXT_PUBLIC_API_SAME_ORIGIN=true, `next dev` proxies
// /api, /uploads and /socket.io to BACKEND_INTERNAL_URL, so one origin (e.g. an ngrok tunnel)
// serves the web app and the API. It is never active outside `next dev` (src/lib/apiOrigin.ts
// applies the same rule in the browser code).
const sameOriginRequested = process.env.NEXT_PUBLIC_API_SAME_ORIGIN === 'true';
const backendInternal = (process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000').replace(/\/+$/, '');

function sameOriginRewrites() {
  return [
    { source: '/api/:path*', destination: `${backendInternal}/api/:path*` },
    { source: '/uploads/:path*', destination: `${backendInternal}/uploads/:path*` },
    // API documentation (Swagger UI and its JSON), so it can be reviewed through the tunnel too.
    { source: '/docs/', destination: `${backendInternal}/docs/` },
    { source: '/docs', destination: `${backendInternal}/docs/` },
    { source: '/docs/:path+', destination: `${backendInternal}/docs/:path+` },
    { source: '/socket.io', destination: `${backendInternal}/socket.io/` },
    { source: '/socket.io/', destination: `${backendInternal}/socket.io/` },
    { source: '/socket.io/:path+', destination: `${backendInternal}/socket.io/:path+` },
  ];
}

const apiOrigin = (process.env.NEXT_PUBLIC_API_BASE || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');
const apiWs = apiOrigin.replace(/^http/, 'ws');

const google = [
  'https://www.googletagmanager.com',
  'https://*.google-analytics.com',
  'https://pagead2.googlesyndication.com',
  'https://*.googlesyndication.com',
  'https://*.doubleclick.net',
  'https://*.google.com',
  'https://*.gstatic.com',
];

const cspReportOnly = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"} ${google.join(' ')}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https: ${apiOrigin}`,
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin} ${apiWs} ${google.join(' ')}${isProd ? '' : ' ws://localhost:3000'}`,
  `frame-src ${google.join(' ')}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'Content-Security-Policy-Report-Only', value: cspReportOnly },
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
];

/** @type {import('next').NextConfig} */
const baseConfig = {
  experimental: { cpus: 1 },
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'placehold.co' },
    ],
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  // T-050: legacy asset URLs (404 before) → the real files.
  async redirects() {
    return [
      // W4: the customer workspace (was /dashboard/renter) and the links stored in BnB notifications.
      { source: '/dashboard/renter', destination: '/dashboard/customer', permanent: true },
      { source: '/dashboard/renter/:path*', destination: '/dashboard/customer/:path*', permanent: true },
      // W4-B6: one admin console (the admin and super-admin duplicates merged; access by permission).
      { source: '/dashboard/admin', destination: '/dashboard/super', permanent: true },
      { source: '/dashboard/admin/listings', destination: '/dashboard/super/listings', permanent: true },
      { source: '/dashboard/admin/users', destination: '/dashboard/super/users', permanent: true },
      { source: '/dashboard/admin/payments', destination: '/dashboard/super/payments', permanent: true },
      { source: '/dashboard/admin/subscriptions', destination: '/dashboard/super/subscriptions', permanent: true },
      { source: '/dashboard/admin/reports', destination: '/dashboard/super/reports', permanent: true },
      { source: '/lister', destination: '/dashboard/lister/list', permanent: true },
      { source: '/lister/list', destination: '/dashboard/lister/list', permanent: true },
      { source: '/lister/subscriptions', destination: '/dashboard/lister/billing', permanent: true },
      { source: '/trips', destination: '/dashboard/trips', permanent: false },
      { source: '/trips/:ref', destination: '/dashboard/trips/:ref', permanent: false },
      { source: '/host/reservations', destination: '/dashboard/lister/reservations', permanent: false },
      { source: '/host/reservations/:id', destination: '/dashboard/lister/reservations/:id', permanent: false },
      { source: '/site.webmanifest', destination: '/manifest.json', permanent: true },
      { source: '/apple-touch-icon.png', destination: '/favicon-180x180.png', permanent: true },
      { source: '/apple-touch-icon-precomposed.png', destination: '/favicon-180x180.png', permanent: true },
      { source: '/icon.png', destination: '/favicon-192x192.png', permanent: true },
      { source: '/og-image.png', destination: '/opengraph-image', permanent: true },
      // W4 (D-27): Rentals live under /rentals; the old browse pages redirect there (query strings are kept).
      { source: '/browse', destination: '/rentals/search', permanent: true },
      { source: '/featured', destination: '/rentals/search?featured=true', permanent: true },
      { source: '/counties/:county', destination: '/rentals/search?county=:county', permanent: true },
      { source: '/areas/:county/:area', destination: '/rentals/search?county=:county&area=:area', permanent: true },
      // W5 CF-2 (A-52): /rentals and /stays became landing pages; old result URLs (any filter) answer 308 to
      // the search pages with the same query (Next passes the query string through).
      { source: '/rentals', has: [{ type: 'query', key: 'county' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'constituency' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'ward' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'area' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'type' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'bedrooms' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'min' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'max' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'minPrice' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'maxPrice' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'amenities' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'featured' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'q' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'sort' }], destination: '/rentals/search', permanent: true },
      { source: '/rentals', has: [{ type: 'query', key: 'page' }], destination: '/rentals/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'county' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'area' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'checkIn' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'checkOut' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'guests' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'minPrice' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'maxPrice' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'type' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'amenities' }], destination: '/stays/search', permanent: true },
      { source: '/stays', has: [{ type: 'query', key: 'page' }], destination: '/stays/search', permanent: true },
      { source: '/properties/:id', destination: '/rentals/:id', permanent: true },
    ];
  },
};

/** @param {string} phase */
module.exports = (phase) => {
  const sameOrigin = sameOriginRequested && phase === PHASE_DEVELOPMENT_SERVER;
  if (sameOriginRequested && !sameOrigin) {
    console.warn('[config] NEXT_PUBLIC_API_SAME_ORIGIN is ignored outside `next dev`');
  }
  if (!sameOrigin) return baseConfig;
  return {
    ...baseConfig,
    // Socket.IO requests /socket.io/ (trailing slash); Next must not redirect it.
    skipTrailingSlashRedirect: true,
    async rewrites() {
      return sameOriginRewrites();
    },
  };
};
module.exports.sameOriginRewrites = sameOriginRewrites;
