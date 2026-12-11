// backend/src/modules/fees/fees.service.ts — W6 (A-55, spec §7, §13): CribSpot's processing fee on pay-now bookings.
//
// Versioned FeeSchedule rows: the highest version is in force; each change needs a reason, creates a new version
// and is audited. A booking snapshots the schedule id at acceptance, so a change applies only to bookings
// accepted after it. Types: PERCENT (basis points), FLAT (KES) or RANGES (bands on the booking total, each a
// percentage or a flat amount); an optional minimum and maximum apply to any type; the fee never exceeds the
// amount it is charged on. With no schedule saved, the default is 4%.
import { FeeType, Prisma, type FeeSchedule } from "@prisma/client";
import { Router, type Request } from "express";
import prisma from "../../utils/prisma";
import { auditLog } from "../../utils/audit";
import { DomainError } from "../../lib/http/errors";
import { registry, z } from "../../lib/openapi/registry";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";

type Tx = Prisma.TransactionClient;

export const FeeBandSchema = z.object({
  upToKes: z.number().int().min(0).max(100_000_000).nullable().openapi({ description: "Upper bound of the band (inclusive); null = no upper bound (the last band)." }),
  type: z.enum(["PERCENT", "FLAT"]),
  percentBp: z.number().int().min(0).max(10_000).optional().openapi({ description: "Basis points (400 = 4%)." }),
  flatKes: z.number().int().min(0).max(10_000_000).optional(),
});
export const FeeScheduleInputSchema = registry.register(
  "FeeScheduleInput",
  z
    .object({
      type: z.enum(["PERCENT", "FLAT", "RANGES"]),
      percentBp: z.number().int().min(0).max(10_000).optional().openapi({ description: "PERCENT: basis points (400 = 4%; 0 allowed)." }),
      flatKes: z.number().int().min(0).max(10_000_000).optional(),
      bands: z.array(FeeBandSchema).min(1).max(20).optional(),
      minFeeKes: z.number().int().min(0).max(10_000_000).nullable().optional(),
      maxFeeKes: z.number().int().min(0).max(10_000_000).nullable().optional(),
    })
    .superRefine((v, ctx) => {
      const need = (cond: boolean, message: string, path: string) => {
        if (!cond) ctx.addIssue({ code: "custom", message, path: [path] });
      };
      if (v.type === "PERCENT") need(v.percentBp !== undefined, "Enter the percentage.", "percentBp");
      if (v.type === "FLAT") need(v.flatKes !== undefined, "Enter the flat fee.", "flatKes");
      if (v.type === "RANGES") {
        need(!!v.bands?.length, "Add at least one band.", "bands");
        const b = v.bands ?? [];
        b.forEach((band, i) => {
          need(band.type !== "PERCENT" || band.percentBp !== undefined, `Band ${i + 1}: enter the percentage.`, "bands");
          need(band.type !== "FLAT" || band.flatKes !== undefined, `Band ${i + 1}: enter the flat fee.`, "bands");
          if (i < b.length - 1) need(band.upToKes !== null && (i === 0 || (b[i - 1].upToKes ?? -1) < band.upToKes), `Band ${i + 1}: bands must go up in order.`, "bands");
        });
        need(b.length > 0 && b[b.length - 1].upToKes === null, "The last band must have no upper limit.", "bands");
      }
      if (v.minFeeKes != null && v.maxFeeKes != null) need(v.maxFeeKes >= v.minFeeKes, "The maximum fee cannot be below the minimum.", "maxFeeKes");
    })
);
export type FeeScheduleInput = z.infer<typeof FeeScheduleInputSchema>;
type Band = z.infer<typeof FeeBandSchema>;

export const DEFAULT_FEE: FeeScheduleInput = { type: "PERCENT", percentBp: 400 };

type Sched = Pick<FeeSchedule, "type" | "percentBp" | "flatKes" | "bands" | "minFeeKes" | "maxFeeKes"> | FeeScheduleInput;
const pct = (amount: number, bp: number) => Math.round((amount * bp) / 10_000);

/** The fee on `amountKes` under a schedule: whole KES, within [min, max] and never above the amount. */
export function computeFee(s: Sched, amountKes: number): number {
  if (amountKes <= 0) return 0;
  let fee = 0;
  if (s.type === FeeType.PERCENT) fee = pct(amountKes, s.percentBp ?? 0);
  else if (s.type === FeeType.FLAT) fee = s.flatKes ?? 0;
  else {
    const bands = (s.bands ?? []) as Band[];
    const band = bands.find((b) => b.upToKes === null || amountKes <= b.upToKes) ?? bands[bands.length - 1];
    if (band) fee = band.type === "PERCENT" ? pct(amountKes, band.percentBp ?? 0) : (band.flatKes ?? 0);
  }
  if (s.minFeeKes != null) fee = Math.max(fee, s.minFeeKes);
  if (s.maxFeeKes != null) fee = Math.min(fee, s.maxFeeKes);
  return Math.max(0, Math.min(fee, amountKes));
}

/** Plain words for a schedule ("4%", "KES 150", "KES 150 up to KES 5,000; 4% above"), with the min and max. */
export function describeFee(s: Sched): string {
  const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
  const p = (bp: number) => `${(bp / 100).toLocaleString("en-KE", { maximumFractionDigits: 2 })}%`;
  let text: string;
  if (s.type === FeeType.PERCENT) text = p(s.percentBp ?? 0);
  else if (s.type === FeeType.FLAT) text = kes(s.flatKes ?? 0);
  else {
    const bands = (s.bands ?? []) as Band[];
    text = bands
      .map((b, i) => {
        const v = b.type === "PERCENT" ? p(b.percentBp ?? 0) : kes(b.flatKes ?? 0);
        const from = i === 0 ? 0 : (bands[i - 1].upToKes ?? 0) + 1;
        return b.upToKes === null ? `${v} from ${kes(from)}` : `${v} from ${kes(from)} to ${kes(b.upToKes)}`;
      })
      .join("; ");
  }
  const lim = [s.minFeeKes != null ? `at least ${kes(s.minFeeKes)}` : "", s.maxFeeKes != null ? `at most ${kes(s.maxFeeKes)}` : ""].filter(Boolean).join(", ");
  return lim ? `${text} (${lim})` : text;
}

/** The schedule in force. Creates version 1 (the 4% default) on first use, race-safe. */
export async function currentFeeSchedule(tx: Tx | typeof prisma = prisma): Promise<FeeSchedule> {
  const top = await tx.feeSchedule.findFirst({ orderBy: { version: "desc" } });
  if (top) return top;
  await tx.$executeRaw`INSERT INTO "FeeSchedule" ("id", "version", "type", "percentBp", "reason") VALUES ('fee_default_v1', 1, 'PERCENT', 400, 'Default (spec §7): 4%') ON CONFLICT ("version") DO NOTHING`;
  return tx.feeSchedule.findFirstOrThrow({ orderBy: { version: "desc" } });
}

export async function saveFeeSchedule(req: Request, input: FeeScheduleInput, reason: string) {
  const before = await currentFeeSchedule();
  const data = {
    type: input.type as FeeType,
    percentBp: input.type === "PERCENT" ? (input.percentBp ?? 0) : null,
    flatKes: input.type === "FLAT" ? (input.flatKes ?? 0) : null,
    bands: input.type === "RANGES" ? (input.bands as Prisma.InputJsonValue) : Prisma.JsonNull,
    minFeeKes: input.minFeeKes ?? null,
    maxFeeKes: input.maxFeeKes ?? null,
  };
  // The version number is unique: a concurrent save fails with P2002 and is answered 409.
  const created = await prisma.feeSchedule
    .create({ data: { ...data, version: before.version + 1, reason, createdById: req.user?.id ?? null } })
    .catch((e) => {
      if ((e as { code?: string }).code === "P2002") throw new DomainError("STATE_CHANGED", 409, "The fee schedule changed in the meantime. Reload and try again.");
      throw e;
    });
  await auditLog(req, {
    action: "FEE_SCHEDULE_UPDATED",
    targetType: "FEE_SCHEDULE",
    targetId: created.id,
    metadata: { reason, fromVersion: before.version, toVersion: created.version, from: describeFee(before), to: describeFee(created) },
  });
  return created;
}

export function feeView(s: FeeSchedule) {
  return { id: s.id, version: s.version, type: s.type, percentBp: s.percentBp, flatKes: s.flatKes, bands: s.bands as Band[] | null, minFeeKes: s.minFeeKes, maxFeeKes: s.maxFeeKes, description: describeFee(s), reason: s.reason, createdAt: s.createdAt };
}

/* --------------------------------- routes --------------------------------- */

export const FeeScheduleSchema = registry.register(
  "FeeSchedule",
  z.object({
    id: z.string(),
    version: z.number().int(),
    type: z.enum(["PERCENT", "FLAT", "RANGES"]),
    percentBp: z.number().int().nullable(),
    flatKes: z.number().int().nullable(),
    bands: z.array(FeeBandSchema).nullable(),
    minFeeKes: z.number().int().nullable(),
    maxFeeKes: z.number().int().nullable(),
    description: z.string().openapi({ example: "4%" }),
    reason: z.string(),
    createdAt: z.string(),
  })
);
const SaveFeeBody = registry.register("SaveFeeScheduleRequest", z.strictObject({ schedule: FeeScheduleInputSchema, reason: z.string().trim().min(3).max(1000) }));
const PreviewBody = registry.register("FeePreviewRequest", z.strictObject({ schedule: FeeScheduleInputSchema, amountsKes: z.array(z.number().int().min(0).max(100_000_000)).min(1).max(20) }));

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new DomainError("VALIDATION_ERROR", 400, r.error.issues[0]?.message ?? "The request is invalid.", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return r.data;
}

export const adminFeeRoutes = Router();
adminFeeRoutes.use(verifyToken, requireAuth, requirePermission("MANAGE_PLATFORM_FEES"));
adminFeeRoutes.get("/", async (_req, res, next) => {
  try {
    const cur = await currentFeeSchedule();
    const history = await prisma.feeSchedule.findMany({ orderBy: { version: "desc" }, take: 20 });
    res.json({ current: feeView(cur), history: history.map(feeView), default: DEFAULT_FEE });
  } catch (e) {
    next(e);
  }
});
adminFeeRoutes.put("/", async (req, res, next) => {
  try {
    const b = parse(SaveFeeBody, req.body);
    res.json({ current: feeView(await saveFeeSchedule(req, b.schedule, b.reason)) });
  } catch (e) {
    next(e);
  }
});
adminFeeRoutes.post("/preview", async (req, res, next) => {
  try {
    const b = parse(PreviewBody, req.body);
    res.json({ description: describeFee(b.schedule), rows: b.amountsKes.map((a) => ({ amountKes: a, feeKes: computeFee(b.schedule, a), hostNetKes: a - computeFee(b.schedule, a) })) });
  } catch (e) {
    next(e);
  }
});

const errJson = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
const sec = [{ bearerAuth: [] }];
registry.registerPath({
  method: "get",
  path: "/api/admin/fee-schedule",
  tags: ["Finance"],
  summary: "The processing-fee schedule in force and its history",
  description: "Super admin, or `MANAGE_PLATFORM_FEES`. With nothing saved, version 1 is the 4% default.",
  security: sec,
  responses: { 200: { description: "Current schedule and the last 20 versions.", content: { "application/json": { schema: z.object({ current: FeeScheduleSchema, history: z.array(FeeScheduleSchema), default: FeeScheduleInputSchema }) } } }, 401: errJson("Not signed in."), 403: errJson("Lacks the permission.") },
});
registry.registerPath({
  method: "put",
  path: "/api/admin/fee-schedule",
  tags: ["Finance"],
  summary: "Save a new fee-schedule version (audited)",
  description: "Super admin, or `MANAGE_PLATFORM_FEES`. A reason is required. Applies only to bookings accepted after the change; accepted bookings keep their snapshot.",
  security: sec,
  request: { body: { required: true, content: { "application/json": { schema: SaveFeeBody } } } },
  responses: { 200: { description: "Saved.", content: { "application/json": { schema: z.object({ current: FeeScheduleSchema }) } } }, 400: errJson("Invalid schedule (`VALIDATION_ERROR`)."), 401: errJson("Not signed in."), 403: errJson("Lacks the permission."), 409: errJson("Changed in the meantime (`STATE_CHANGED`).") },
});
registry.registerPath({
  method: "post",
  path: "/api/admin/fee-schedule/preview",
  tags: ["Finance"],
  summary: "Live calculator: the fee and host net for sample booking totals",
  security: sec,
  request: { body: { required: true, content: { "application/json": { schema: PreviewBody } } } },
  responses: { 200: { description: "Fee per amount.", content: { "application/json": { schema: z.object({ description: z.string(), rows: z.array(z.object({ amountKes: z.number().int(), feeKes: z.number().int(), hostNetKes: z.number().int() })) }) } } }, 400: errJson("Invalid schedule."), 401: errJson("Not signed in."), 403: errJson("Lacks the permission.") },
});
