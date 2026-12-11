// T-050 (R-M10, R-M22): server-side helpers for per-page metadata.
export const SITE_URL = "https://cribspot.co.ke";
export const SITE_NAME = "CribSpot Kenya";

/**
 * The API origin for server-side fetches (no trailing slash, no /api). W7-6: BACKEND_INTERNAL_URL, when set, wins
 * (the server reaches the API directly, e.g. localhost during UAT); it is not set in production, where the public
 * API origin is used as before.
 */
export function apiOrigin(): string {
  const raw = process.env.BACKEND_INTERNAL_URL || process.env.NEXT_PUBLIC_API_BASE || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
  return raw.replace(/\/+$/, "").replace(/\/api$/, "");
}

/** The public API origin, for URLs written into pages (share images, structured data). Never the internal URL. */
export function publicApiOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_API_BASE || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
  return raw.replace(/\/+$/, "").replace(/\/api$/, "");
}

/** Absolute URL for a stored media path (uploads are stored relative since T-022b). */
export function absoluteMedia(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  return `${publicApiOrigin()}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** Plain text, collapsed whitespace, cut at a word boundary to `max` characters. */
export function summary(text: string | null | undefined, max = 160): string | undefined {
  const t = (text || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20))}…`;
}
