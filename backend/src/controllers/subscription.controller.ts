// backend/src/controllers/subscription.controller.ts
import { Request, Response } from "express";
import { getActiveSubscription, getPublishedCount } from "../utils/subscriptionUtils";
import { logError } from "../lib/http/serverError";

export const getMySubscription = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const active = await getActiveSubscription(userId);

    // Keep backward-friendly response:
    // - if none: message
    // - else: include full stacked subs + aggregate
    if (!active.aggregate.activeCount) {
      return res.json({ message: "No active subscription", active });
    }

    return res.json(active);
  } catch (err) {
    logError("getMySubscription error", err);
    return res.status(500).json({ message: "Failed to fetch subscription" });
  }
};

// GET /api/subscriptions/usage
export const getUsage = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const active = await getActiveSubscription(userId);
    const usedPublished = await getPublishedCount(userId);

    return res.json({
      remainingListings: active.aggregate.remainingListings,
      remainingFeatured: active.aggregate.remainingFeatured,
      totalListings: active.aggregate.totalListings,
      totalFeatured: active.aggregate.totalFeatured,
      usedPublished,
      activeCount: active.aggregate.activeCount,
      expiresAtSoonest: active.aggregate.expiresAtSoonest,
    });
  } catch (err) {
    logError("getUsage error", err);
    return res.status(500).json({ message: "Failed to fetch usage" });
  }
};