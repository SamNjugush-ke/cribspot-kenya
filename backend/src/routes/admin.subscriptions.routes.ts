//src/routes/admin.subscriptions.routes.ts
import express from "express";
import { legacyValidate } from "../lib/http/legacyValidate";
import { AdminExtendBodySchema, AdminGrantBodySchema, AdminResetUsageBodySchema } from "../modules/payments/payments.schemas";
import { requirePermission } from "../middlewares/requirePermission";
import {
  adminListSubscriptions,
  adminGrantSubscription,
  adminExtendSubscription,
  adminResetSubscriptionUsage,
} from "../controllers/admin.subscriptions.controller";

const router = express.Router();

// List
router.get(
  "/",
  requirePermission("VIEW_QUOTA_DASHBOARDS"),
  adminListSubscriptions
);

// Grant (manual assign)
router.post(
  "/grant",
  requirePermission("ASSIGN_PACKAGES"),
  legacyValidate({ body: AdminGrantBodySchema }, { key: "error" }),
  adminGrantSubscription
);

// Extend
router.patch(
  "/:id/extend",
  requirePermission("ASSIGN_PACKAGES"),
  legacyValidate({ body: AdminExtendBodySchema }, { key: "error" }),
  adminExtendSubscription
);

// Reset usage
router.patch(
  "/:id/reset-usage",
  requirePermission("ASSIGN_PACKAGES"),
  legacyValidate({ body: AdminResetUsageBodySchema }, { key: "error" }),
  adminResetSubscriptionUsage
);

export default router;
