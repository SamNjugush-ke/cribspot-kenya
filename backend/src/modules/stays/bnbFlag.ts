// backend/src/modules/stays/bnbFlag.ts — BnB Stays feature flag (A-49, §17.9, E-8).
// FEATURE_BNB (env) is the kill switch; SystemSetting.config.bnb.enabled turns BnB off at runtime.
// When either is off, every BnB route answers 404 (the guard runs before the routers),
// except the admin settings route, which only the env kill switch closes, so an admin who turns
// BnB off at runtime can turn it on again (H-035).
import type { NextFunction, Request, Response } from "express";
import { env } from "../../config/env";
import prisma from "../../utils/prisma";

/** Every path prefix that belongs to BnB Stays. */
export const BNB_PREFIXES = [
  "/api/stays",
  "/api/reservations",
  "/api/host",
  "/api/admin/stays",
  "/api/admin/reservations",
  "/api/admin/stay-disputes",
  "/api/admin/hosts",
  "/api/admin/bnb",
];

export type BnbConfig = { enabled: boolean; hostCancellationReview: { count: number; days: number } };
export const BNB_DEFAULTS: BnbConfig = { enabled: true, hostCancellationReview: { count: 3, days: 90 } };

const posInt = (v: unknown, d: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 3650 ? (v as number) : d);

/** SystemSetting.config.bnb with defaults (missing or invalid values fall back to the defaults). */
export async function bnbConfig(): Promise<BnbConfig> {
  const row = await prisma.systemSetting.findFirst({ select: { config: true } });
  const raw = ((row?.config ?? {}) as Record<string, unknown>).bnb as Partial<BnbConfig> | undefined;
  const review = (raw?.hostCancellationReview ?? {}) as Partial<BnbConfig["hostCancellationReview"]>;
  return {
    enabled: raw?.enabled === false ? false : true,
    hostCancellationReview: { count: posInt(review.count, BNB_DEFAULTS.hostCancellationReview.count), days: posInt(review.days, BNB_DEFAULTS.hostCancellationReview.days) },
  };
}

export const bnbSwitchOn = () => env.FEATURE_BNB === "true";

export async function bnbEnabled(): Promise<boolean> {
  return bnbSwitchOn() && (await bnbConfig()).enabled;
}

/** Behind FEATURE_BNB only (H-035): the runtime switch lives here. */
export const BNB_SETTINGS_PATH = "/api/admin/bnb/settings";

const notFound = (res: Response) =>
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found.", requestId: String(res.locals.requestId ?? "") } });

/** 404 for every BnB route while BnB is off (fails closed: a settings read error also answers 404). */
export async function requireBnb(req: Request, res: Response, next: NextFunction) {
  const path = `${req.baseUrl}${req.path}`.replace(/\/+$/, "");
  if (path === BNB_SETTINGS_PATH) return bnbSwitchOn() ? next() : notFound(res);
  let on = false;
  try {
    on = await bnbEnabled();
  } catch {
    on = false;
  }
  if (on) return next();
  return notFound(res);
}
