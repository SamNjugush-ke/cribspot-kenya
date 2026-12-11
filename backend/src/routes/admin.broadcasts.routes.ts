import express from "express";

import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { requirePermission } from "../middlewares/requirePermission";

import { sendBroadcast, listBroadcastHistory } from "../controllers/admin.broadcasts.controller";

const router = express.Router();

router.use(verifyToken, requireAuth);

// A-67 (H-042): announcements need SEND_ANNOUNCEMENTS everywhere (menu, page and API). The super admin
// holds it through "all"; an admin only when it is granted in Access control.
router.post("/send", requirePermission("SEND_ANNOUNCEMENTS"), sendBroadcast);
router.get("/history", requirePermission("SEND_ANNOUNCEMENTS"), listBroadcastHistory);

export default router;
