// §16.7 (A-34, T-057): coupon administration (mounted at /api/admin/coupons, behind verifyToken +
// requireAuth from the admin router) and the checkout quote handler.
import { Router, type Request, type Response } from "express";
import { CouponRedemptionStatus, PaymentStatus, Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { requirePermission } from "../../middlewares/requirePermission";
import { legacyValidate } from "../../lib/http/legacyValidate";
import { serverError } from "../../lib/http/serverError";
import { auditLog } from "../../utils/audit";
import { CreateCouponSchema, UpdateCouponSchema } from "./coupon.schemas";
import { CouponError, normalizeCouponCode, quote } from "./coupon.service";

type CouponBody = {
  code?: string;
  description?: string | null;
  percentOff?: number | null;
  amountOff?: number | null;
  startsAt?: Date;
  endsAt?: Date | null;
  maxRedemptions?: number | null;
  perUserLimit?: number;
  appliesToAllPlans?: boolean;
  planIds?: string[];
  isActive?: boolean;
};

const INCLUDE = { applicablePlans: { include: { subscriptionPlan: { select: { id: true, name: true } } } } } as const;

async function view(id: string) {
  const c = await prisma.coupon.findUnique({ where: { id }, include: INCLUDE });
  if (!c) return null;
  const [redeemed, reserved] = await Promise.all([
    prisma.couponRedemption.count({ where: { couponId: id, status: CouponRedemptionStatus.REDEEMED } }),
    prisma.couponRedemption.count({ where: { couponId: id, status: CouponRedemptionStatus.RESERVED, payment: { status: PaymentStatus.PENDING } } }),
  ]);
  const { applicablePlans, ...rest } = c;
  return { ...rest, plans: applicablePlans.map((p) => p.subscriptionPlan), redeemed, reserved };
}

/** Business rules on the final state of a coupon (create and update). Returns an error message or null. */
async function invalid(next: { percentOff: number | null; amountOff: number | null; startsAt: Date; endsAt: Date | null; appliesToAllPlans: boolean; planIds: string[] }) {
  if ((next.percentOff == null) === (next.amountOff == null)) return "Give either a percentage or an amount off, not both.";
  if (next.endsAt && next.endsAt <= next.startsAt) return "The end date must be after the start date.";
  if (!next.appliesToAllPlans) {
    if (next.planIds.length === 0) return "Choose at least one package, or apply the coupon to all packages.";
    const found = await prisma.subscriptionPlan.count({ where: { id: { in: next.planIds } } });
    if (found !== new Set(next.planIds).size) return "One of the chosen packages does not exist.";
  }
  return null;
}

const used = (couponId: string) => prisma.couponRedemption.count({ where: { couponId, status: { not: CouponRedemptionStatus.RELEASED } } });
const taken = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export const adminCouponRoutes = Router();
adminCouponRoutes.use(requirePermission("MANAGE_PACKAGES"));

adminCouponRoutes.get("/", async (_req, res) => {
  try {
    const ids = await prisma.coupon.findMany({ orderBy: { createdAt: "desc" }, select: { id: true } });
    res.json((await Promise.all(ids.map((c) => view(c.id)))).filter(Boolean));
  } catch (err) {
    serverError(res, "Failed to load coupons", err);
  }
});

adminCouponRoutes.post("/", legacyValidate({ body: CreateCouponSchema }, { message: "Please check the coupon details." }), async (req: Request, res: Response) => {
  try {
    const b = req.body as CouponBody & { code: string };
    const next = {
      percentOff: b.percentOff ?? null,
      amountOff: b.amountOff ?? null,
      startsAt: b.startsAt ?? new Date(),
      endsAt: b.endsAt ?? null,
      appliesToAllPlans: b.appliesToAllPlans ?? false,
      planIds: b.planIds ?? [],
    };
    const problem = await invalid(next);
    if (problem) return res.status(400).json({ message: problem, code: "INVALID_COUPON" });
    const created = await prisma.coupon.create({
      data: {
        code: normalizeCouponCode(b.code),
        description: b.description ?? null,
        ...next,
        planIds: undefined,
        maxRedemptions: b.maxRedemptions ?? null,
        perUserLimit: b.perUserLimit ?? 1,
        isActive: b.isActive ?? true,
        createdById: req.user!.id,
        applicablePlans: next.appliesToAllPlans ? undefined : { create: next.planIds.map((subscriptionPlanId) => ({ subscriptionPlanId })) },
      } as Prisma.CouponUncheckedCreateInput,
    });
    await auditLog(req, { action: "COUPON_CREATED", targetType: "COUPON", targetId: created.id, metadata: { code: created.code } });
    res.status(201).json(await view(created.id));
  } catch (err) {
    if (taken(err)) return res.status(409).json({ message: "That coupon code is already used.", code: "COUPON_CODE_TAKEN" });
    serverError(res, "Failed to create the coupon", err);
  }
});

adminCouponRoutes.get("/:id", async (req, res) => {
  try {
    const v = await view(req.params.id);
    if (!v) return res.status(404).json({ message: "Coupon not found" });
    res.json(v);
  } catch (err) {
    serverError(res, "Failed to load the coupon", err);
  }
});

adminCouponRoutes.patch("/:id", legacyValidate({ body: UpdateCouponSchema }, { message: "Please check the coupon details." }), async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const cur = await prisma.coupon.findUnique({ where: { id }, include: { applicablePlans: true } });
    if (!cur) return res.status(404).json({ message: "Coupon not found" });
    const b = req.body as CouponBody;
    const code = b.code ? normalizeCouponCode(b.code) : cur.code;
    const discountChanged = (b.percentOff !== undefined && b.percentOff !== cur.percentOff) || (b.amountOff !== undefined && b.amountOff !== cur.amountOff);
    if ((code !== cur.code || discountChanged) && (await used(id)) > 0) {
      return res.status(409).json({ message: "This coupon has been used: its code and discount can no longer change.", code: "COUPON_IN_USE" });
    }
    const next = {
      percentOff: b.percentOff !== undefined ? b.percentOff : cur.percentOff,
      amountOff: b.amountOff !== undefined ? b.amountOff : cur.amountOff,
      startsAt: b.startsAt ?? cur.startsAt,
      endsAt: b.endsAt !== undefined ? b.endsAt : cur.endsAt,
      appliesToAllPlans: b.appliesToAllPlans ?? cur.appliesToAllPlans,
      planIds: b.planIds ?? cur.applicablePlans.map((p) => p.subscriptionPlanId),
    };
    const problem = await invalid(next);
    if (problem) return res.status(400).json({ message: problem, code: "INVALID_COUPON" });
    await prisma.$transaction(async (tx) => {
      await tx.coupon.update({
        where: { id },
        data: {
          code,
          description: b.description !== undefined ? b.description : cur.description,
          percentOff: next.percentOff,
          amountOff: next.amountOff,
          startsAt: next.startsAt,
          endsAt: next.endsAt,
          appliesToAllPlans: next.appliesToAllPlans,
          maxRedemptions: b.maxRedemptions !== undefined ? b.maxRedemptions : cur.maxRedemptions,
          perUserLimit: b.perUserLimit ?? cur.perUserLimit,
          isActive: b.isActive ?? cur.isActive,
        },
      });
      if (b.planIds !== undefined || b.appliesToAllPlans !== undefined) {
        await tx.couponPlan.deleteMany({ where: { couponId: id } });
        if (!next.appliesToAllPlans) await tx.couponPlan.createMany({ data: next.planIds.map((subscriptionPlanId) => ({ couponId: id, subscriptionPlanId })) });
      }
    });
    await auditLog(req, { action: "COUPON_UPDATED", targetType: "COUPON", targetId: id, metadata: { fields: Object.keys(b) } });
    res.json(await view(id));
  } catch (err) {
    if (taken(err)) return res.status(409).json({ message: "That coupon code is already used.", code: "COUPON_CODE_TAKEN" });
    serverError(res, "Failed to update the coupon", err);
  }
});

adminCouponRoutes.post("/:id/deactivate", async (req, res) => {
  try {
    const r = await prisma.coupon.updateMany({ where: { id: req.params.id }, data: { isActive: false } });
    if (r.count === 0) return res.status(404).json({ message: "Coupon not found" });
    await auditLog(req, { action: "COUPON_DEACTIVATED", targetType: "COUPON", targetId: req.params.id });
    res.json(await view(req.params.id));
  } catch (err) {
    serverError(res, "Failed to deactivate the coupon", err);
  }
});

adminCouponRoutes.delete("/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const cur = await prisma.coupon.findUnique({ where: { id }, select: { code: true } });
    if (!cur) return res.status(404).json({ message: "Coupon not found" });
    if ((await prisma.couponRedemption.count({ where: { couponId: id } })) > 0) {
      return res.status(409).json({ message: "This coupon has been used; deactivate it instead.", code: "COUPON_IN_USE" });
    }
    await prisma.$transaction([prisma.couponPlan.deleteMany({ where: { couponId: id } }), prisma.coupon.delete({ where: { id } })]);
    await auditLog(req, { action: "COUPON_DELETED", targetType: "COUPON", targetId: id, metadata: { code: cur.code } });
    res.json({ message: "Coupon deleted" });
  } catch (err) {
    serverError(res, "Failed to delete the coupon", err);
  }
});

adminCouponRoutes.get("/:id/redemptions", async (req, res) => {
  try {
    if (!(await prisma.coupon.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ message: "Coupon not found" });
    const rows = await prisma.couponRedemption.findMany({
      where: { couponId: req.params.id },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        id: true,
        status: true,
        discountKes: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true } },
        payment: { select: { id: true, status: true, amount: true, createdAt: true } },
      },
    });
    res.json(rows);
  } catch (err) {
    serverError(res, "Failed to load redemptions", err);
  }
});

/** POST /api/payments/quote — the price with an optional coupon; nothing is reserved. */
export async function quoteHandler(req: Request, res: Response) {
  try {
    const userId = req.user!.id;
    const { planId, couponCode, targetSubscriptionId } = req.body as { planId: string; couponCode?: string; targetSubscriptionId?: string | null };
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!plan || !plan.isActive) return res.status(404).json({ message: "Plan not found or inactive" });
    if (targetSubscriptionId) {
      const sub = await prisma.subscription.findUnique({ where: { id: targetSubscriptionId }, select: { userId: true } });
      if (!sub || sub.userId !== userId) return res.status(400).json({ message: "Invalid targetSubscriptionId (not found or not owned by user)" });
    }
    const q = await quote({ userId, planId, listPriceKes: plan.price, couponCode: couponCode ?? null });
    res.json({ planId, ...q });
  } catch (err) {
    // safe: domain error message (CouponError texts are written for end users)
    if (err instanceof CouponError) return res.status(400).json({ message: err.message, code: err.code });
    serverError(res, "Failed to price the package", err);
  }
}
