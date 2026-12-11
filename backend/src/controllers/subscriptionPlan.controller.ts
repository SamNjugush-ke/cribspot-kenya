import { Request, Response } from "express";
import prisma from "../utils/prisma";
import { PlanScope } from "@prisma/client";
import { logError } from "../lib/http/serverError";
import { planRuleProblem } from "../modules/plans/planRules";

function isFiniteNumber(v: any) {
  const n = Number(v);
  return Number.isFinite(n);
}

type PlanBody = {
  name?: string;
  price?: number;
  durationInDays?: number;
  totalListings?: number;
  featuredListings?: number;
  stayListings?: number;
  stayFeatured?: number;
  scope?: PlanScope;
};

export const createPlan = async (req: Request, res: Response) => {
  try {
    // Body already parsed by CreatePlanBodySchema (defaults: allowances 0, scope RENTAL).
    const { name, price, durationInDays, totalListings, featuredListings, stayListings, stayFeatured, scope } = req.body as PlanBody;

    if (!name?.trim()) return res.status(400).json({ message: "name is required" });
    if (![price, durationInDays, totalListings, featuredListings].every(isFiniteNumber)) {
      return res.status(400).json({
        message: "price, durationInDays, totalListings, featuredListings must be numbers",
      });
    }
    const allowances = {
      scope: scope ?? PlanScope.RENTAL,
      totalListings: Number(totalListings),
      featuredListings: Number(featuredListings),
      stayListings: Number(stayListings ?? 0),
      stayFeatured: Number(stayFeatured ?? 0),
    };
    const problem = planRuleProblem(allowances);
    if (problem) return res.status(400).json({ message: problem, code: "VALIDATION_ERROR" });

    const plan = await prisma.subscriptionPlan.create({
      data: { name: name.trim(), price: Number(price), durationInDays: Number(durationInDays), ...allowances },
    });

    return res.status(201).json(plan);
  } catch (err) {
    logError("createPlan error", err);
    return res.status(500).json({ message: "Failed to create plan" });
  }
};

export const getAllPlans = async (_req: Request, res: Response) => {
  try {
    // Public list: ONLY plans visible for new subscriptions
    const plans = await prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
    });
    return res.json(plans);
  } catch (err) {
    logError("getAllPlans error", err);
    return res.status(500).json({ message: "Failed to fetch plans" });
  }
};

export const updatePlan = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const body = req.body as PlanBody;

    const existing = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: "Plan not found" });

    const data: any = {};
    if (body.name !== undefined) data.name = String(body.name).trim();
    for (const key of ["price", "durationInDays", "totalListings", "featuredListings", "stayListings", "stayFeatured"] as const) {
      if (body[key] === undefined) continue;
      if (!isFiniteNumber(body[key])) return res.status(400).json({ message: `${key} must be a number` });
      data[key] = Number(body[key]);
    }
    if (body.scope !== undefined && body.scope !== existing.scope) {
      // §16.6: the type is locked once any subscription uses the package.
      const used = await prisma.subscription.count({ where: { planId: id } });
      if (used > 0) {
        return res.status(409).json({
          message: "The package type cannot change once someone has bought it. Create a new package instead.",
          code: "PLAN_TYPE_LOCKED",
        });
      }
      data.scope = body.scope;
    }

    const problem = planRuleProblem({
      scope: data.scope ?? existing.scope,
      totalListings: data.totalListings ?? existing.totalListings,
      featuredListings: data.featuredListings ?? existing.featuredListings,
      stayListings: data.stayListings ?? existing.stayListings,
      stayFeatured: data.stayFeatured ?? existing.stayFeatured,
    });
    if (problem) return res.status(400).json({ message: problem, code: "VALIDATION_ERROR" });

    const updated = await prisma.subscriptionPlan.update({ where: { id }, data });
    return res.json(updated);
  } catch (err) {
    logError("updatePlan error", err);
    return res.status(500).json({ message: "Failed to update plan" });
  }
};

/**
 * togglePlanStatus = "retire/reactivate" (strict)
 * - Blocks turning OFF if there are active subscriptions (your current behavior).
 */
export async function togglePlanStatus(req: Request, res: Response) {
  try {
    const id = String(req.params.id);
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) return res.status(404).json({ error: "Plan not found" });

    // If trying to deactivate via toggle, block if there are active subscriptions
    if (plan.isActive) {
      const now = new Date();
      const activeSubs = await prisma.subscription.count({
        where: { planId: id, isActive: true, expiresAt: { gt: now } },
      });
      if (activeSubs > 0) {
        return res.status(400).json({
          error: "Plan has active subscriptions. Use suspension (sales off) approach instead.",
        });
      }
    }

    const updated = await prisma.subscriptionPlan.update({
      where: { id },
      data: { isActive: !plan.isActive },
    });

    return res.json(updated);
  } catch (err) {
    logError("togglePlanStatus error", err);
    return res.status(500).json({ error: "Failed to toggle plan status" });
  }
}

/**
 * suspendPlan = "sales off" (lenient)
 * - Allowed even when there are active subscriptions.
 * - Makes plan invisible to new subscribers (public list filters isActive=true),
 *   but existing subscribers keep their planId unchanged.
 */
export const suspendPlan = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);

    const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) return res.status(404).json({ error: "Plan not found" });

    if (!plan.isActive) {
      return res.json({ ...plan, message: "Plan is already suspended (sales off)." });
    }

    const updated = await prisma.subscriptionPlan.update({
      where: { id },
      data: { isActive: false },
    });

    return res.json({ ...updated, message: "Plan suspended. Existing subscribers remain unaffected." });
  } catch (err) {
    logError("suspendPlan error", err);
    return res.status(500).json({ error: "Failed to suspend plan" });
  }
};

/**
 * resumePlan = "sales on"
 * - Re-enables a previously suspended plan so it becomes visible again to new subscribers.
 */
export const resumePlan = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);

    const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) return res.status(404).json({ error: "Plan not found" });

    if (plan.isActive) {
      return res.json({ ...plan, message: "Plan is already active (sales on)." });
    }

    const updated = await prisma.subscriptionPlan.update({
      where: { id },
      data: { isActive: true },
    });

    return res.json({ ...updated, message: "Plan resumed (sales on). It is now visible for new subscriptions." });
  } catch (err) {
    logError("resumePlan error", err);
    return res.status(500).json({ error: "Failed to resume plan" });
  }
};

/**
 * deletePlan
 * - If there are active subscriptions, we SUSPEND instead of deleting (as requested).
 * - If no active subs, we hard delete.
 */
export const deletePlan = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);

    const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) return res.status(404).json({ error: "Plan not found" });

    const now = new Date();
    const activeSubs = await prisma.subscription.count({
      where: { planId: id, isActive: true, expiresAt: { gt: now } },
    });

    // If active subs exist: suspend (sales off) instead of delete
    if (activeSubs > 0) {
      const suspended = await prisma.subscriptionPlan.update({
        where: { id },
        data: { isActive: false },
      });

      return res.status(200).json({
        success: true,
        action: "suspended",
        message:
          "Plan has active subscriptions, so it cannot be deleted. It has been suspended (sales off) instead.",
        plan: suspended,
      });
    }

    await prisma.subscriptionPlan.delete({ where: { id } });

    return res.json({ success: true, action: "deleted", message: "Plan deleted successfully" });
  } catch (err) {
    logError("deletePlan error", err);
    return res.status(500).json({ error: "Failed to delete plan" });
  }
};

export const getAllPlansAdmin = async (_req: Request, res: Response) => {
  try {
    const plans = await prisma.subscriptionPlan.findMany({
      orderBy: { createdAt: "desc" },
    });
    return res.json(plans);
  } catch (err) {
    logError("getAllPlansAdmin error", err);
    return res.status(500).json({ message: "Failed to fetch plans" });
  }
};

