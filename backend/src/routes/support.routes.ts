// backend/src/routes/support.routes.ts
import { Router } from "express";
import { legacyValidate } from "../lib/http/legacyValidate";
import * as M from "../modules/messaging/messaging.schemas";
import multer from "multer";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import {
  createTicket,
  listTickets,
  getTicket,
  replyToTicket,
  changeTicketStatus,
} from "../controllers/support.controller";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
    files: 2,
  },
});

// ✅ CRITICAL: ensure req.user exists for requireAuth
router.use(verifyToken);
router.use(requireAuth);

router.post(
  "/tickets",
  upload.fields([
    { name: "file", maxCount: 1 },
    { name: "files", maxCount: 2 },
  ]),
  legacyValidate({ body: M.CreateTicketBodySchema }, { message: "Please keep the subject under 200 and the message under 10,000 characters." }),
  createTicket
);

router.get("/tickets", legacyValidate({ query: M.TicketListQuerySchema }), listTickets);
router.get("/tickets/:id", getTicket);

router.post(
  "/tickets/:id/messages",
  upload.fields([
    { name: "file", maxCount: 1 },
    { name: "files", maxCount: 2 },
  ]),
  legacyValidate({ body: M.TicketReplyBodySchema }, { message: "Replies can be up to 10,000 characters." }),
  replyToTicket
);

router.patch("/tickets/:id/status", legacyValidate({ body: M.TicketStatusBodySchema }), changeTicketStatus);

export default router;