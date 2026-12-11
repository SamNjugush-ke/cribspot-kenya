// backend/src/modules/settings/platformRules.ts — W5b (SC-21, A-57): every business figure is a platform setting.
//
// Stored in SystemSetting.config under typed keys — bnb.timing, bnb.policies, listings, coupons — validated by one
// Zod schema with defaults, so a missing or invalid key falls back to its default (per section). Read through one
// cached accessor (invalidated on save). Values apply to NEW events only: reservations snapshot their deadlines,
// their refund/outcome due dates and their cancellation-policy thresholds when each window starts.
import { Router, type Request } from "express";
import prisma from "../../utils/prisma";
import { auditLog } from "../../utils/audit";
import { logger } from "../../lib/logger";
import { DomainError } from "../../lib/http/errors";
import { registry, z } from "../../lib/openapi/registry";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { UNIT_TYPE_GROUPS } from "../properties/listingQuality.groups";
import { currentFeeSchedule, describeFee } from "../fees/fees.service";

const int = (min: number, max: number, def: number, description: string) => z.number().int().min(min).max(max).default(def).openapi({ description });
const range = (min: number, max: number) => z.object({ min: z.number().int().min(0).max(50), max: z.number().int().min(0).max(50) }).refine((r) => r.max >= r.min, "The maximum cannot be below the minimum.").default({ min, max });
/** An object whose missing fields take their defaults, and which is its own default when missing. */
const withDefaults = <T extends z.ZodType>(schema: T) => schema.default(schema.parse({}) as never);
const policy = (hours: number, percent: number) =>
  withDefaults(
    z.object({
      fullRefundHours: int(0, 8760, hours, "A full refund when the guest cancels at least this many hours before check-in (0 = always)."),
      laterRefundPercent: int(0, 100, percent, "The share refunded when the guest cancels later than that."),
    })
  );

export const BnbTimingSchema = withDefaults(
  z.object({
    hostAnswerHours: int(1, 720, 6, "Hours the host has to accept or decline a request."),
    paymentHours: int(1, 720, 6, "Hours the guest has to pay and submit the reference after acceptance (pay now)."),
    hostConfirmHours: int(1, 720, 6, "Hours the host has to confirm a submitted payment."),
    refundAutoConfirmDays: int(0, 365, 7, "Days after the refund reference until an unanswered refund is recorded as received (0 = at once)."),
    paymentOutcomeDays: int(0, 365, 7, "Days the host has to answer \"Did the guest pay?\" (0 = at once)."),
    maxPendingRequests: int(1, 100, 6, "Booking requests a guest may have waiting at the same time."),
  })
);
export const PoliciesSchema = withDefaults(z.object({ FLEXIBLE: policy(24, 0), MODERATE: policy(120, 0), FIRM: policy(336, 50) }));
const ListingRulesObject = z.object({
    rentMinKes: int(1, 100_000_000, 1_000, "Lowest monthly rent per unit (KES)."),
    rentMaxKes: int(1, 100_000_000, 1_000_000, "Highest monthly rent per unit (KES)."),
    descriptionMinChars: int(0, 2_000, 30, "Shortest description for a rental or a stay."),
    bathroomsAboveBedrooms: int(0, 20, 3, "Bathrooms may exceed bedrooms by at most this many."),
    bedrooms: z
      .object({
        RESIDENTIAL: range(UNIT_TYPE_GROUPS.RESIDENTIAL.bedroomsMin, UNIT_TYPE_GROUPS.RESIDENTIAL.bedroomsMax),
        SINGLE_ROOM: range(UNIT_TYPE_GROUPS.SINGLE_ROOM.bedroomsMin, UNIT_TYPE_GROUPS.SINGLE_ROOM.bedroomsMax),
        COMMERCIAL: range(UNIT_TYPE_GROUPS.COMMERCIAL.bedroomsMin, UNIT_TYPE_GROUPS.COMMERCIAL.bedroomsMax),
      })
      .default({ RESIDENTIAL: { min: UNIT_TYPE_GROUPS.RESIDENTIAL.bedroomsMin, max: UNIT_TYPE_GROUPS.RESIDENTIAL.bedroomsMax }, SINGLE_ROOM: { min: UNIT_TYPE_GROUPS.SINGLE_ROOM.bedroomsMin, max: UNIT_TYPE_GROUPS.SINGLE_ROOM.bedroomsMax }, COMMERCIAL: { min: UNIT_TYPE_GROUPS.COMMERCIAL.bedroomsMin, max: UNIT_TYPE_GROUPS.COMMERCIAL.bedroomsMax } }),
    contactRevealsPerVisitorPerHour: int(1, 10_000, 30, "New phone/email reveals one visitor may make per hour."),
    contactRevealsPerListingPerHour: int(1, 100_000, 200, "New reveals one listing or stay may receive per hour."),
});
export const ListingRulesSchema = withDefaults(
  ListingRulesObject.refine((l) => l.rentMaxKes >= l.rentMinKes, { message: "The highest rent cannot be below the lowest.", path: ["rentMaxKes"] })
);
export const CouponRulesSchema = withDefaults(z.object({ priceFloorKes: int(1, 1_000_000, 1, "The lowest price a coupon can bring a package to (A-34: never free, so at least KES 1).") }));

/** W6 (A-55, spec §13): pay now, wallet and withdrawals. The guest payment window is bnb.timing.paymentHours and the
 *  refund auto-confirm is bnb.timing.refundAutoConfirmDays (reused). The fee schedule is versioned separately (FeeSchedule). */
export const PaymentRulesSchema = withDefaults(
  z.object({
    releaseDelayDays: int(0, 365, 7, "Days after the check-in date (00:00 Nairobi) until a pay-now booking's earnings can be withdrawn (0 = on the check-in date)."),
    minWithdrawalKes: int(0, 10_000_000, 500, "Smallest withdrawal a host may request (KES; 0 = any amount)."),
    payoutCoolingOffHours: int(0, 720, 48, "Hours a new or changed payout method waits before it can be used (0 = no wait)."),
    maxOpenWithdrawals: int(1, 20, 1, "Withdrawals a host may have open at the same time."),
    cribspotBearsMpesaCharges: z.boolean().default(true).openapi({ description: "CribSpot pays the M-PESA charges on refunds and payouts (the fee covers them)." }),
    b2cPayoutsEnabled: z
      .boolean()
      .default(false)
      .refine((v) => v === false, "Automatic M-PESA payouts are not available yet (they need a B2C-enabled Paybill).")
      .openapi({ description: "Automatic M-PESA B2C payouts (interface only: needs a B2C-enabled Paybill; stays off)." }),
  })
);

/** W7-5 (T-124): first-party analytics — how long funnel events are kept. */
export const AnalyticsRulesSchema = withDefaults(
  z.object({
    eventRetentionDays: int(1, 3650, 180, "Days first-party analytics events (ids only) are kept before the nightly clean-up deletes them."),
  })
);

export const PlatformRulesSchema = registry.register(
  "PlatformRules",
  z.object({
    bnb: withDefaults(z.object({ timing: BnbTimingSchema, policies: PoliciesSchema })),
    listings: ListingRulesSchema,
    coupons: CouponRulesSchema,
    payments: PaymentRulesSchema,
    analytics: AnalyticsRulesSchema,
  })
);
export type PlatformRules = z.infer<typeof PlatformRulesSchema>;
export const RULE_DEFAULTS: PlatformRules = PlatformRulesSchema.parse({});

/** W6-0: figures users never see stay out of the public payload (anti-abuse limits). Admins read them in full. */
const PRIVATE_LISTING_KEYS = ["contactRevealsPerVisitorPerHour", "contactRevealsPerListingPerHour"] as const;
export const PublicPlatformRulesSchema = registry.register(
  "PublicPlatformRules",
  PlatformRulesSchema.extend({
    listings: ListingRulesObject.omit({ contactRevealsPerVisitorPerHour: true, contactRevealsPerListingPerHour: true }),
    payments: PaymentRulesSchema.unwrap().omit({ b2cPayoutsEnabled: true }),
    currentFee: z
      .object({ version: z.number().int(), type: z.enum(["PERCENT", "FLAT", "RANGES"]), percentBp: z.number().int().nullable(), flatKes: z.number().int().nullable(), bands: z.unknown().nullable(), minFeeKes: z.number().int().nullable(), maxFeeKes: z.number().int().nullable(), description: z.string() })
      .openapi({ description: "W6: CribSpot's processing fee on pay-now bookings, as now in force (bookings keep the fee fixed at acceptance)." }),
  })
);
export function publicRules(r: PlatformRules) {
  const listings: Record<string, unknown> = { ...r.listings };
  for (const k of PRIVATE_LISTING_KEYS) delete listings[k];
  const payments: Record<string, unknown> = { ...r.payments };
  delete payments.b2cPayoutsEnabled;
  return { ...r, listings, payments };
}

/* ------------------------------ reading (cached) ------------------------------ */

type Config = Record<string, unknown> & { bnb?: Record<string, unknown> };
const section = <S extends z.ZodType>(schema: S, value: unknown, name: string): z.infer<S> => {
  const r = schema.safeParse(value ?? undefined);
  if (r.success) return r.data;
  logger.warn({ section: name }, "[rules] stored value invalid; defaults used");
  return schema.parse(undefined);
};
export function rulesFromConfig(config: Config | null | undefined): PlatformRules {
  const c = (config ?? {}) as Config;
  return {
    bnb: { timing: section(BnbTimingSchema, c.bnb?.timing, "bnb.timing"), policies: section(PoliciesSchema, c.bnb?.policies, "bnb.policies") },
    listings: section(ListingRulesSchema, c.listings, "listings"),
    coupons: section(CouponRulesSchema, c.coupons, "coupons"),
    payments: section(PaymentRulesSchema, c.payments, "payments"),
    analytics: section(AnalyticsRulesSchema, c.analytics, "analytics"),
  };
}

const TTL_MS = 30_000;
let cache: { value: PlatformRules; at: number } | null = null;
let loading: Promise<PlatformRules> | null = null;

/** The rules, from the database at most every 30 s (and at once after a save in this process). */
export async function getRules(): Promise<PlatformRules> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  loading ??= prisma.systemSetting
    .findFirst({ select: { config: true } })
    .then((row) => rulesFromConfig(row?.config as Config))
    .catch(() => cache?.value ?? RULE_DEFAULTS)
    .then((value) => {
      cache = { value, at: Date.now() };
      return value;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}
/** Synchronous read for rule checks inside sync code; the request middleware keeps it fresh. */
export function currentRules(): PlatformRules {
  if (!cache || Date.now() - cache.at >= TTL_MS) void getRules();
  return cache?.value ?? RULE_DEFAULTS;
}
export function invalidateRules() {
  cache = null;
}
/** Express middleware: make sure the cached rules are fresh before the handlers' synchronous checks run. */
export const warmRules = (_req: Request, _res: unknown, next: () => void) => {
  getRules().finally(next);
};

/** "6 hours", "1 day", "2 days", "immediately". */
export function formatHours(hours: number): string {
  if (hours <= 0) return "immediately";
  if (hours % 24 === 0) return `${hours / 24} day${hours === 24 ? "" : "s"}`;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}
export const formatDays = (days: number) => formatHours(days * 24);

/* --------------------------------- saving --------------------------------- */

function diff(a: unknown, b: unknown, path = ""): Record<string, [unknown, unknown]> {
  if (typeof a === "object" && a && typeof b === "object" && b) {
    const out: Record<string, [unknown, unknown]> = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) Object.assign(out, diff((a as never)[k], (b as never)[k], path ? `${path}.${k}` : k));
    return out;
  }
  return a === b ? {} : { [path]: [a, b] };
}

export const SaveRulesBodySchema = registry.register("SavePlatformRulesRequest", z.strictObject({ rules: PlatformRulesSchema, reason: z.string().trim().min(3).max(1000) }));

export async function saveRules(req: Request, rules: PlatformRules, reason: string) {
  const before = await getRules();
  const row = await prisma.systemSetting.findFirst();
  const config = { ...((row?.config ?? {}) as Config) };
  config.bnb = { ...((config.bnb ?? {}) as Record<string, unknown>), timing: rules.bnb.timing, policies: rules.bnb.policies };
  config.listings = rules.listings;
  config.coupons = rules.coupons;
  config.payments = rules.payments;
  config.analytics = rules.analytics;
  if (row) await prisma.systemSetting.update({ where: { id: row.id }, data: { config: config as object } });
  else await prisma.systemSetting.create({ data: { brandName: "CribSpot Kenya", supportEmail: "support@cribspot.co.ke", config: config as object } });
  invalidateRules();
  const after = await getRules();
  const changes = diff(before, after);
  await auditLog(req, { action: "PLATFORM_RULES_UPDATED", targetType: "SYSTEM_SETTING", targetId: row?.id ?? "new", metadata: { reason, changes } });
  return { rules: after, changed: Object.keys(changes) };
}

/* --------------------------------- routes --------------------------------- */

export const publicSettingsRoutes = Router();
publicSettingsRoutes.get("/public", async (_req, res, next) => {
  try {
    res.set("Cache-Control", "public, max-age=60");
    const fee = await currentFeeSchedule();
    res.json({ ...publicRules(await getRules()), currentFee: { version: fee.version, type: fee.type, percentBp: fee.percentBp, flatKes: fee.flatKes, bands: fee.bands, minFeeKes: fee.minFeeKes, maxFeeKes: fee.maxFeeKes, description: describeFee(fee) } });
  } catch (e) {
    next(e);
  }
});

export const adminRulesRoutes = Router();
adminRulesRoutes.use(verifyToken, requireAuth, requirePermission("MANAGE_PLATFORM_RULES"));
adminRulesRoutes.get("/", async (_req, res, next) => {
  try {
    res.json({ rules: await getRules(), defaults: RULE_DEFAULTS });
  } catch (e) {
    next(e);
  }
});
adminRulesRoutes.put("/", async (req, res, next) => {
  try {
    const parsed = SaveRulesBodySchema.safeParse(req.body);
    if (!parsed.success) throw new DomainError("VALIDATION_ERROR", 400, parsed.error.issues[0]?.message ?? "The request is invalid.", parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
    res.json(await saveRules(req, parsed.data.rules, parsed.data.reason));
  } catch (e) {
    next(e);
  }
});

const errJson = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
registry.registerPath({
  method: "get",
  path: "/api/settings/public",
  tags: ["Settings"],
  summary: "The platform's rules and limits that users see",
  description: "W5b (SC-21): every figure users see in a rule — BnB windows, cancellation-policy thresholds, listing ranges, the coupon floor. Anti-abuse limits (contact-reveal rate limits) are not included. No secrets. Values apply to new events; existing reservations keep the figures they were given.",
  responses: { 200: { description: "The rules.", content: { "application/json": { schema: PublicPlatformRulesSchema } } } },
});
registry.registerPath({
  method: "get",
  path: "/api/admin/platform-rules",
  tags: ["Settings"],
  summary: "Rules and limits, with their defaults",
  description: "Super admin, or `MANAGE_PLATFORM_RULES`.",
  security: [{ bearerAuth: [] }],
  responses: { 200: { description: "Current rules and defaults.", content: { "application/json": { schema: z.object({ rules: PlatformRulesSchema, defaults: PlatformRulesSchema }) } } }, 401: errJson("Not signed in."), 403: errJson("Lacks the permission.") },
});
registry.registerPath({
  method: "put",
  path: "/api/admin/platform-rules",
  tags: ["Settings"],
  summary: "Change rules and limits (audited)",
  description: "Super admin, or `MANAGE_PLATFORM_RULES`. A reason is required; the audit entry records every changed figure (old → new). Applies to new events only.",
  security: [{ bearerAuth: [] }],
  request: { body: { required: true, content: { "application/json": { schema: SaveRulesBodySchema } } } },
  responses: { 200: { description: "Saved.", content: { "application/json": { schema: z.object({ rules: PlatformRulesSchema, changed: z.array(z.string()) }) } } }, 400: errJson("Invalid value (`VALIDATION_ERROR`)."), 401: errJson("Not signed in."), 403: errJson("Lacks the permission.") },
});
