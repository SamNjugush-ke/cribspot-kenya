// backend/src/routes/payments.routes.ts
import { quoteHandler } from "../modules/coupons/coupon.routes";
import { QuoteBodySchema } from "../modules/coupons/coupon.schemas";
import express from "express";
import { legacyValidate } from "../lib/http/legacyValidate";
import { CheckoutBodySchema } from "../modules/payments/payments.schemas";
import {
  initMpesaPayment,
  mpesaCallback,
  mpesaCallbackWithToken,
  getMyPayments,
  listAllPayments,
} from "../controllers/payments.controller";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { requirePermission } from "../middlewares/requirePermission";

const router = express.Router();

// Initiate STK payment. Authenticated only.
// Checkout body validated (T-039c).
const checkoutBody = legacyValidate({ body: CheckoutBodySchema }, { message: "planId and phone are required" });
router.post("/mpesa/init", verifyToken, requireAuth, checkoutBody, initMpesaPayment);
// §16.7 (T-057): the price with an optional coupon.
router.post("/quote", verifyToken, requireAuth, legacyValidate({ body: QuoteBodySchema }, { message: "planId is required; a coupon code uses 3–40 letters, digits, '-' or '_'." }), quoteHandler);
router.post("/checkout", verifyToken, requireAuth, checkoutBody, initMpesaPayment);
router.post("/stkpush", verifyToken, requireAuth, checkoutBody, initMpesaPayment);

// Provider callbacks. Unauthenticated because Safaricom calls these (T-021).
// The secret-token path is the one to register with Daraja; the legacy paths stay accepted
// but are never trusted alone (every result is confirmed with the STK Query API).
router.post("/mpesa/callback/:token", mpesaCallbackWithToken);
router.post("/mpesa/callback", mpesaCallback);
router.post("/lnm-callback", mpesaCallback);

// Current user's payment history.
router.get("/mine", verifyToken, requireAuth, getMyPayments);

// Admin / super-admin transaction list.
// Uses the controller with filters and plan/user includes.
router.get(
  "/",
  verifyToken,
  requireAuth,
  requirePermission("VIEW_TRANSACTIONS_ALL"),
  listAllPayments
);

export default router;