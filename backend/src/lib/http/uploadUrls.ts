// backend/src/lib/http/uploadUrls.ts — upload URLs are relative (T-022b, R-M24).
// New uploads store `/uploads/...`. Older rows hold absolute URLs on this API's own origins
// (e.g. http://localhost:4000/uploads/... or https://api.cribspot.co.ke/uploads/...); every JSON
// response rewrites those to the relative path (read side only; stored data is not changed).
// URLs on other sites are never touched. The web app resolves `/uploads/...` against the API origin.
import type { NextFunction, Request, Response } from "express";
import { env } from "../../config/env";
import { resolveInside } from "../files/fileType";

const KNOWN_API_ORIGINS = ["https://api.cribspot.co.ke", "https://www.api.cribspot.co.ke"];

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function originOf(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

/** Matches this API's own origins (configured, known production, any loopback port) before `/uploads/`. */
export function ownOriginPattern(publicBaseUrl: string | undefined = env.PUBLIC_BASE_URL): RegExp {
  const origins = [...new Set([...KNOWN_API_ORIGINS, originOf(publicBaseUrl)].filter((o): o is string => !!o))];
  const alternatives = [...origins.map(escapeRe), "https?://(?:localhost|127\\.0\\.0\\.1)(?::\\d+)?"];
  return new RegExp(`(?:${alternatives.join("|")})(?=/uploads/)`, "gi");
}

const PATTERN = ownOriginPattern();

/** Deep copy with own-origin upload URLs made relative (strings, arrays and plain objects only). */
export function relativizeUploads<T>(value: T, pattern: RegExp = PATTERN): T {
  if (typeof value === "string") {
    return (value.includes("/uploads/") ? value.replace(pattern, "") : value) as T;
  }
  if (Array.isArray(value)) return value.map((v) => relativizeUploads(v, pattern)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = relativizeUploads(v, pattern);
    return out as T;
  }
  return value;
}

/** Express middleware: every res.json() body under it goes through relativizeUploads(). */
export function uploadUrlNormaliser(_req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(relativizeUploads(body));
  next();
}

/**
 * The file behind a stored upload URL (relative, or absolute on an own origin), contained in
 * `root` (realpath containment, T-022); null for anything else.
 */
export function uploadFilePath(url: string, root: string): string | null {
  const rel = relativizeUploads(String(url ?? ""));
  if (!rel.startsWith("/uploads/")) return null;
  return resolveInside(root, rel.slice("/uploads/".length));
}
