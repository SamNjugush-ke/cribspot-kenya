// frontend/src/lib/apiOrigin.ts — where the web app reaches the API (W1-17, H-022).
//
// Default (and always in production builds): the configured API origin (NEXT_PUBLIC_API_BASE,
// e.g. https://api.cribspot.co.ke).
//
// Local single-origin mode: NEXT_PUBLIC_API_SAME_ORIGIN=true under `next dev` only. The browser
// then calls the API on the page's own origin (relative URLs) and next.config.js rewrites
// /api, /uploads and /socket.io to BACKEND_INTERNAL_URL, so one tunnel (ngrok) serves both.
// NODE_ENV is inlined by Next ("production" for next build), so this can never be on in a
// production build.

export const API_SAME_ORIGIN =
  process.env.NEXT_PUBLIC_API_SAME_ORIGIN === 'true' && process.env.NODE_ENV === 'development';

const CONFIGURED_API_ORIGIN = (
  process.env.NEXT_PUBLIC_API_BASE ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:4000'
)
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const BACKEND_INTERNAL_ORIGIN = (process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000').replace(/\/+$/, '');

/**
 * Origin for API requests made by the code that is running now (no trailing slash, no /api).
 * Single-origin mode: '' in the browser (same origin), the internal backend on the server.
 */
export const API_ORIGIN = API_SAME_ORIGIN
  ? typeof window === 'undefined'
    ? BACKEND_INTERNAL_ORIGIN
    : ''
  : CONFIGURED_API_ORIGIN;

/** Origin for API URLs written into HTML (images, links): '' in single-origin mode. */
export const PUBLIC_API_ORIGIN = API_SAME_ORIGIN ? '' : CONFIGURED_API_ORIGIN;

/* ---------------------- Upload URLs (T-022b, R-M24) ---------------------- */
// The API stores and returns upload paths relative (`/uploads/...`). The web app and the API are
// different origins in production, so every such path is resolved against the API origin here
// ('' in single-origin mode, where the Next proxy serves /uploads itself).

const IN_HTML = /(\s(?:src|href)=["'])\/uploads\//g;

/** `/uploads/x.png` → `<API origin>/uploads/x.png`; any other value unchanged. */
export function resolveUploadUrl<T>(u: T): T {
  return (typeof u === 'string' && u.startsWith('/uploads/') ? `${PUBLIC_API_ORIGIN}${u}` : u) as T;
}

/** Deep copy of API data with every `/uploads/...` path (also inside HTML) resolved against the API origin. */
export function absolutizeUploads<T>(value: T): T {
  if (!PUBLIC_API_ORIGIN) return value;
  if (typeof value === 'string') {
    if (value.startsWith('/uploads/')) return `${PUBLIC_API_ORIGIN}${value}` as T;
    return (value.includes('/uploads/') ? value.replace(IN_HTML, `$1${PUBLIC_API_ORIGIN}/uploads/`) : value) as T;
  }
  if (Array.isArray(value)) return value.map(absolutizeUploads) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = absolutizeUploads(v);
    return out as T;
  }
  return value;
}
