import { Router } from "express";
import { getAllAlerts, sendAlertNotification } from "../controllers/alert.controller";
import { verifyToken } from "../middlewares/verifyToken";
import { requirePermission } from "../middlewares/requirePermission";
import { optionalVerifyToken } from "../middlewares/optionalVerifyToken";
import { accountLimiter } from "../middlewares/rateLimit";
import { legacyValidate } from "../lib/http/legacyValidate";
import { AlertSendBodySchema, ConsentTokenBodySchema, CreateAlertBodySchema } from "../modules/docs/remaining.docs";
import { confirmAlert, createAlert, unsubscribeAlert } from "../modules/consent/consent.controller";

const router = Router();

// Public, double opt-in (D-34, T-044)
router.post("/", accountLimiter, optionalVerifyToken, legacyValidate({ body: CreateAlertBodySchema }, { plain: true }), createAlert);
router.post("/confirm", legacyValidate({ body: ConsentTokenBodySchema }, { message: "This link is invalid or has expired." }), confirmAlert);
router.post("/unsubscribe", unsubscribeAlert);

// Admin (T-052, R-M8): a real token and permission check (before: requireRole without verifyToken, always 401).
router.get("/", verifyToken, requirePermission("MANAGE_USERS"), getAllAlerts);
router.post(
  "/send",
  verifyToken,
  requirePermission("MANAGE_USERS"),
  legacyValidate({ body: AlertSendBodySchema }, { message: "Enter a location and a message (up to 2,000 characters)." }),
  sendAlertNotification
);

export default router;
