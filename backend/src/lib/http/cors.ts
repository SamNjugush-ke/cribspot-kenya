// backend/src/lib/http/cors.ts — browser origins allowed to call the API and Socket.IO (W1-17, H-022).
import type { CorsOptions } from "cors";
import { DomainError } from "./errors";
import type { Env } from "../../config/env";

const PRODUCTION_ORIGINS = [
  "https://cribspot.co.ke",
  "https://www.cribspot.co.ke",
  "https://api.cribspot.co.ke",
  "https://www.api.cribspot.co.ke",
];
const LOCAL_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"];

/**
 * Parses a comma-separated list of exact origins (scheme://host[:port], no path).
 * Returns the origins and the entries that are not exact origins.
 */
export function parseOriginList(raw: string | undefined): { origins: string[]; invalid: string[] } {
  const origins: string[] = [];
  const invalid: string[] = [];
  for (const entry of (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    let ok = false;
    try {
      const u = new URL(entry);
      ok = (u.protocol === "http:" || u.protocol === "https:") && u.origin === entry;
    } catch {
      ok = false;
    }
    (ok ? origins : invalid).push(entry);
  }
  return { origins, invalid };
}

/**
 * The allow-list. Production: the CribSpot origins only (CORS_EXTRA_ORIGINS is ignored).
 * Otherwise: production origins, localhost:3000, and CORS_EXTRA_ORIGINS (e.g. an ngrok tunnel).
 */
export function allowedWebOrigins(cfg: Pick<Env, "NODE_ENV" | "CORS_EXTRA_ORIGINS">): string[] {
  if (cfg.NODE_ENV === "production") return [...PRODUCTION_ORIGINS];
  return [...new Set([...PRODUCTION_ORIGINS, ...LOCAL_ORIGINS, ...parseOriginList(cfg.CORS_EXTRA_ORIGINS).origins])];
}

/** Express `cors` options: a disallowed browser origin gets 403 CORS_ORIGIN_DENIED (E-7), never 500. */
export function corsOptions(cfg: Pick<Env, "NODE_ENV" | "CORS_EXTRA_ORIGINS">): CorsOptions {
  const allowed = new Set(allowedWebOrigins(cfg));
  return {
    origin(origin, cb) {
      // Non-browser requests (curl, Daraja callbacks) send no Origin.
      if (!origin || allowed.has(origin)) return cb(null, true);
      return cb(new DomainError("CORS_ORIGIN_DENIED", 403, "This origin is not allowed to call the API."), false);
    },
    credentials: true,
  };
}
