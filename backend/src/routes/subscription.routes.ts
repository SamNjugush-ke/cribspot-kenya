//subscription.routes.ts
import express from "express";
import { getMySubscription, getUsage } from "../controllers/subscription.controller";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";

const router = express.Router();

// POST / (subscribeToPlan) was removed in W1-11 (T-020, R-C1): it granted an active
// package without payment. Packages are activated only by a successful payment or an admin grant.
router.get("/me", verifyToken, requireAuth, getMySubscription);
router.get("/usage", verifyToken, requireAuth, getUsage);

export default router;