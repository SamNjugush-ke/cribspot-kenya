// backend/src/config/env.ts
// The ONLY reader of process.env in src/ (T-010). Validated with Zod and fail-closed:
// an invalid configuration throws at import, so the API refuses to start.
// Error messages name variables but never print their values (SC-1).
import "dotenv/config";
import { z } from "zod";

/** Empty strings count as "not set" (as the previous "process.env reads with a || default" did). */
const optional = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().optional()
);

const schema = z.object({
  NODE_ENV: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : "development"),
    z.enum(["development", "test", "production"])
  ),
  PORT: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v : "4000"),
    z.coerce.number().int().min(1).max(65535)
  ),

  DATABASE_URL: z.string().min(1, "is required"),
  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  JWT_EXPIRES_IN: optional,

  WEB_URL: optional,
  FRONTEND_URL: optional,
  APP_BASE_URL: optional,
  PUBLIC_BASE_URL: optional,

  MPESA_BASE_URL: optional,
  MPESA_CONSUMER_KEY: optional,
  MPESA_CONSUMER_SECRET: optional,
  MPESA_SHORT_CODE: optional,
  MPESA_PASSKEY: optional,
  MPESA_TILL_NUMBER: optional,
  MPESA_CALLBACK_URL: optional,
  /** Secret path segment of POST /api/payments/mpesa/callback/:token (T-021). */
  MPESA_CALLBACK_TOKEN: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().min(32, "must be at least 32 characters").optional()
  ),
  DOCS_PUBLIC: optional,
  /** W7-4 (T-123): shared secret for GET /api/metrics from a scraper (header X-Metrics-Token); optional. */
  METRICS_TOKEN: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().min(32, "must be at least 32 characters").optional()
  ),

  MAIL_FROM: optional,
  SMTP_HOST: optional,
  SMTP_PORT: optional,
  SMTP_USER: optional,
  SMTP_PASS: optional,
  SMTP_DEBUG: optional,
  SMTP_VERIFY_ON_STARTUP: optional,
  CONTACT_FORM_TO: optional,

  REDIS_URL: optional,
  UPLOADS_DIR: optional,
  /** Non-production only: extra exact browser origins for CORS, comma-separated (W1-17). */
  CORS_EXTRA_ORIGINS: optional,
  CLOUDINARY_CLOUD_NAME: optional,
  CLOUDINARY_API_KEY: optional,
  CLOUDINARY_API_SECRET: optional,
  CLOUDINARY_UPLOAD_FOLDER: optional,
  /** BnB Stays kill switch (A-49, §17.9): "true" enables every BnB route; anything else → 404. */
  FEATURE_BNB: optional,
  /** AES-256-GCM key for host bank account numbers (A-49 §17.3): base64 of exactly 32 bytes. */
  HOST_PAYMENT_ENC_KEY: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be base64 of exactly 32 bytes").optional()
  ),
});

export type Env = z.infer<typeof schema>;

/** Variables that must be set when NODE_ENV=production. */
const PRODUCTION_REQUIRED: (keyof Env)[] = [
  "PUBLIC_BASE_URL",
  "MPESA_BASE_URL",
  "MPESA_CONSUMER_KEY",
  "MPESA_CONSUMER_SECRET",
  "MPESA_SHORT_CODE",
  "MPESA_PASSKEY",
  "MPESA_CALLBACK_URL",
  "MPESA_CALLBACK_TOKEN",
  "SMTP_HOST",
  "SMTP_USER",
  "SMTP_PASS",
];

/** Optional services: outside production a missing group only produces a warning. */
const SERVICE_GROUPS: Record<string, (keyof Env)[]> = {
  "M-PESA payments": ["MPESA_BASE_URL", "MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORT_CODE", "MPESA_PASSKEY", "MPESA_CALLBACK_URL", "MPESA_CALLBACK_TOKEN"],
  "email (SMTP)": ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"],
};

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

/**
 * Pure: validates a raw environment object. Returns the typed config and any
 * warnings; throws ConfigError (variable names only, never values) when invalid.
 */
export function parseEnv(raw: Record<string, string | undefined>): { env: Env; warnings: string[] } {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => {
      const name = i.path.join(".") || "(root)";
      const missing = raw[name] === undefined || raw[name] === "";
      return missing && i.code !== "custom" ? `${name} is required` : `${name} ${i.message}`;
    });
    throw new ConfigError(problems);
  }
  const env = result.data;
  const warnings: string[] = [];

  if (env.NODE_ENV === "production") {
    const missing = PRODUCTION_REQUIRED.filter((k) => !env[k]);
    if (missing.length) throw new ConfigError(missing.map((k) => `${k} is required in production`));
    if (env.CORS_EXTRA_ORIGINS) warnings.push("CORS_EXTRA_ORIGINS is ignored in production");
    if (env.FEATURE_BNB === "true" && !env.HOST_PAYMENT_ENC_KEY) throw new ConfigError(["HOST_PAYMENT_ENC_KEY is required in production when FEATURE_BNB is on"]);
  } else {
    const invalid = (env.CORS_EXTRA_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => {
        if (!s) return false;
        try {
          const u = new URL(s);
          return !((u.protocol === "http:" || u.protocol === "https:") && u.origin === s);
        } catch {
          return true;
        }
      });
    if (invalid.length) throw new ConfigError([`CORS_EXTRA_ORIGINS must list exact origins (scheme://host[:port]); ${invalid.length} invalid entr${invalid.length === 1 ? "y" : "ies"}`]);
    for (const [service, keys] of Object.entries(SERVICE_GROUPS)) {
      const missing = keys.filter((k) => !env[k]);
      if (missing.length) warnings.push(`${service} not fully configured (missing ${missing.join(", ")})`);
    }
  }
  return { env, warnings };
}

function load(): Env {
  const { env, warnings } = parseEnv(process.env);
  for (const w of warnings) console.warn(`[config] ${w}`);
  return env;
}

export const env: Env = load();
export const isProd = env.NODE_ENV === "production";
