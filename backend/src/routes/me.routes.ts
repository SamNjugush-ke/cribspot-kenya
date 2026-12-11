// backend/src/routes/me.routes.ts — the signed-in user's own resources (T-035).
import { Router } from "express";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { allowancesFor } from "../modules/allowances/allowance.service";

const router = Router();

// GET /api/me/allowances — per active package and in total (§16.6).
router.get("/allowances", verifyToken, requireAuth, async (req, res) => {
  try {
    return res.json(await allowancesFor(req.user!.id));
  } catch {
    return res.status(500).json({ message: "Failed to load allowances" });
  }
});

export default router;
