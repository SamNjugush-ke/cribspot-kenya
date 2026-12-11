// T-053 (R-M5): per-account lockout. After MAX_FAILURES failed sign-ins within WINDOW, the account key
// is locked for LOCK; a successful sign-in clears it. Keys are SHA-256 hashes of the lower-cased
// email, recorded for unknown emails too, so lockouts reveal nothing about which accounts exist.
// The per-IP limiter (T-036) still applies on top.
import crypto from "crypto";
import prisma from "../../utils/prisma";

export const MAX_FAILURES = 10;
export const WINDOW_MINUTES = 15;
export const LOCK_MINUTES = 15;

export const throttleKey = (emailLower: string) => crypto.createHash("sha256").update(`login:${emailLower}`).digest("hex");

/** Minutes until the lock ends, or 0 when not locked. */
export async function lockedMinutes(key: string): Promise<number> {
  const row = await prisma.loginThrottle.findUnique({ where: { key }, select: { lockedUntil: true } });
  const ms = row?.lockedUntil ? row.lockedUntil.getTime() - Date.now() : 0;
  return ms > 0 ? Math.ceil(ms / 60_000) : 0;
}

/**
 * Atomic (one upsert statement): counts a failure in the current window and locks at the limit.
 * Times come from the application, like every other timestamp Prisma writes (no SQL now(), whose
 * value in a `timestamp without time zone` column depends on the session's time zone).
 */
export async function recordFailure(key: string): Promise<void> {
  const now = new Date();
  const windowCutoff = new Date(now.getTime() - WINDOW_MINUTES * 60_000);
  const lockUntil = new Date(now.getTime() + LOCK_MINUTES * 60_000);
  await prisma.$executeRaw`
    INSERT INTO "LoginThrottle" ("key", "failures", "windowStart", "lockedUntil", "updatedAt")
    VALUES (${key}, 1, ${now}, NULL, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = CASE WHEN "LoginThrottle"."windowStart" < ${windowCutoff} THEN 1 ELSE "LoginThrottle"."failures" + 1 END,
      "windowStart" = CASE WHEN "LoginThrottle"."windowStart" < ${windowCutoff} THEN ${now} ELSE "LoginThrottle"."windowStart" END,
      "lockedUntil" = CASE
        WHEN (CASE WHEN "LoginThrottle"."windowStart" < ${windowCutoff} THEN 1 ELSE "LoginThrottle"."failures" + 1 END) >= ${MAX_FAILURES}
          THEN ${lockUntil}
        ELSE "LoginThrottle"."lockedUntil" END,
      "updatedAt" = ${now}`;
}

export async function clearFailures(key: string): Promise<void> {
  await prisma.loginThrottle.deleteMany({ where: { key } });
}
