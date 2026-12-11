// backend/prisma/seedConfig.ts — fail-closed configuration of the development seed (T-038, R-H7).
// There is no default password: SEED_PASSWORD must be set (at least 10 characters, D-38) and is
// never printed. The seed refuses to run with NODE_ENV=production.

export class SeedConfigError extends Error {}

export type SeedConfig = { password: string; emailDomain: string };

export const SEED_PASSWORD_MIN = 10;
/** The domain of the existing seed accounts; override with SEED_EMAIL_DOMAIN (e.g. seed.cribspot.test). */
export const DEFAULT_SEED_EMAIL_DOMAIN = "cribspot.co.ke";

export function seedConfig(env: Record<string, string | undefined>): SeedConfig {
  if (env.NODE_ENV === "production") {
    throw new SeedConfigError("[seed] refusing to run with NODE_ENV=production");
  }
  const password = env.SEED_PASSWORD ?? "";
  if (!password) throw new SeedConfigError("[seed] SEED_PASSWORD is required (there is no default password)");
  if (password.length < SEED_PASSWORD_MIN) {
    throw new SeedConfigError(`[seed] SEED_PASSWORD must be at least ${SEED_PASSWORD_MIN} characters`);
  }
  const emailDomain = (env.SEED_EMAIL_DOMAIN || DEFAULT_SEED_EMAIL_DOMAIN).trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(emailDomain)) throw new SeedConfigError("[seed] SEED_EMAIL_DOMAIN is not a valid domain");
  return { password, emailDomain };
}
