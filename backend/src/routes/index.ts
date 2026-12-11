//backend/src/routes/index.ts
import { adminRulesRoutes, publicSettingsRoutes } from "../modules/settings/platformRules";
import { adminFeeRoutes } from "../modules/fees/fees.service";
import { financeRoutes } from "../modules/finance/finance.routes";
import { walletRoutes } from "../modules/finance/wallet.routes";
import newsletterRoutes from "../modules/consent/newsletter.routes";
import { hostRoutes } from "../modules/stays/host.routes";
import { reservationRoutes } from "../modules/stays/reservation.routes";
import { publicStayRoutes } from "../modules/stays/public.routes";
import { bnbAdminRoutes } from "../modules/stays/admin";
import { Router } from "express";
import { healthRoutes } from "../modules/health/health.routes";
import { analyticsEventRoutes } from "../modules/analytics/events";
import { myListRoutes } from "../modules/me/myLists";

import users from "./users";
import accessRoles from "./access.roles";
import accessUsers from "./access.users";
import audit from "./audit";
import amenityRoutes from "./amenity.routes";
import propertyRoutes from "./property.routes";
import subscriptionPlanRoutes from "./subscriptionPlan.routes";
import subscriptionRoutes from "./subscription.routes";
import paymentRoutes from "./payments.routes";
import meRoutes from "./me.routes";
import supportRoutes from "./support.routes";
import contactRoutes from "./contact.routes";

import authRoutes from "./auth.routes";
import blogRoutes from "./blog.routes";
import commentRoutes from "./comment.routes";
import favoriteRoutes from "./favorite.routes";
import messageRoutes from "./message.routes";
import notificationRoutes from "./notification.routes";
import analyticsRoutes from "./analytics.routes";
import agentRoutes from "./agent.routes";
import uploadRoutes from "./upload.routes";
import alertRoutes from "./alert.routes";
import adminRoutes from "./admin.routes";
import sendBroadcast from "./admin.broadcasts.routes";

const api = Router();
// W7-4 (T-123): readiness, metrics and System health — mounted first so no other router shadows them.
api.use(healthRoutes);
// W7-5 (T-124): first-party funnel events (consent-gated in the browser) and the admin funnel.
api.use(analyticsEventRoutes);
// W7f (A-66): my alerts and saved stays (before the /alerts router).
api.use(myListRoutes);

// Core / RBAC
api.use("/users", users);
api.use("/access/roles", accessRoles);
api.use("/access/users", accessUsers);
api.use("/audit", audit);

// Public contact
api.use("/contact", contactRoutes);

// Domain: Listings & Amenities
api.use("/amenities", amenityRoutes);
api.use("/properties", propertyRoutes);

// Billing: Plans / Subscriptions / Payments
api.use("/plans", subscriptionPlanRoutes);
api.use("/subscriptions", subscriptionRoutes);
api.use("/payments", paymentRoutes);
api.use("/me", meRoutes);

// Support / Helpdesk
api.use("/support", supportRoutes);

// Content & Other Modules
api.use("/auth", authRoutes);
api.use("/blogs", blogRoutes);
api.use("/comments", commentRoutes);
api.use("/favorites", favoriteRoutes);
api.use("/messages", messageRoutes);
api.use("/notifications", notificationRoutes);
api.use("/analytics", analyticsRoutes);
api.use("/agents", agentRoutes);
api.use("/upload", uploadRoutes);
api.use("/uploads", uploadRoutes);
api.use("/alerts", alertRoutes);
api.use("/newsletter", newsletterRoutes);
// A-49 BnB Stays (every BnB prefix is behind the FEATURE_BNB guard in createApp)
// W5b (SC-21): platform rules — public figures and the super admin's "Rules and limits".
api.use("/settings", publicSettingsRoutes);
api.use("/admin/platform-rules", adminRulesRoutes);
api.use("/admin/fee-schedule", adminFeeRoutes); // W6 (spec §7)
api.use("/admin/finance", financeRoutes); // W6: refunds, withdrawals, ledger
api.use("/wallet", walletRoutes); // W6: host earnings, payout methods, withdrawals
api.use("/host", hostRoutes);
api.use("/reservations", reservationRoutes);
api.use("/stays", publicStayRoutes);
api.use("/admin", bnbAdminRoutes); // BnB admin paths only (stays, hosts, reservations, stay-disputes, bnb)
api.use("/admin", adminRoutes);

// Messaging
api.use("/admin/broadcasts", sendBroadcast);

// Basic health for quick smoke-tests
api.get("/health", (_req, res) =>
  res.json({ ok: true, uptime: process.uptime(), ts: new Date().toISOString() })
);

export default api;
