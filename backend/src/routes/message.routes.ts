// backend/src/routes/message.routes.ts
import express from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { legacyValidate } from "../lib/http/legacyValidate";
import * as M from "../modules/messaging/messaging.schemas";
import { Role } from "@prisma/client";

import { verifyToken } from "../middlewares/verifyToken";
import { requireRole } from "../middlewares/requireRole";

import {
  listThreads,
  userUnreadCount,
  getThread,
  postMessageToThread,
  markThreadRead,
  startDirectByEmail,
  validateRecipientEmail,
  validateRecipient,
  startListingEnquiry,
  adminBroadcast,
} from "../controllers/message.controller";

const router = express.Router();

/**
 * All message endpoints require a signed-in, not banned, not deactivated user (T-046, R-M7).
 */
router.use(verifyToken, requireAuth);

/**
 * Recipient validation:
 * - validateRecipientEmail: returns { ok: true/false } (no hints)
 * - validateRecipient: returns { user } (id/email/name/role), used for “start by email” UX
 *
 * Keep both to avoid breaking any frontend calls.
 */
router.get("/validate-recipient-email", legacyValidate({ query: M.RecipientQuerySchema }, { message: "Please enter a valid email address." }), validateRecipientEmail);
router.get("/validate-recipient", legacyValidate({ query: M.RecipientQuerySchema }, { message: "Please enter a valid email address." }), validateRecipient);

/**
 * Threads
 */
router.get("/threads", legacyValidate({ query: M.ThreadsQuerySchema }), listThreads);
// Enquiry from a listing page (R-M25).
router.post("/threads", legacyValidate({ body: M.ListingEnquiryBodySchema }, { message: "Please write a message (up to 5,000 characters)." }), startListingEnquiry);
router.get("/unread-count", legacyValidate({ query: M.ThreadsQuerySchema }), userUnreadCount);
router.get("/threads/:id", legacyValidate({ query: M.ThreadPageQuerySchema }, { message: "Invalid page." }), getThread);

/**
 * Posting messages
 */
router.post("/threads/:id/messages", legacyValidate({ body: M.MessageContentBodySchema }, { message: M.MESSAGE_TOO_LONG }), postMessageToThread);
router.post("/threads/:id/read", markThreadRead);

/**
 * Start direct by email (creates or returns DIRECT conversation)
 * Body: { email, subject? }
 */
router.post("/start-direct", legacyValidate({ body: M.StartDirectBodySchema }, { message: "Please check the email address and keep the subject under 200 characters." }), startDirectByEmail);

/**
 * Admin broadcast → creates BROADCAST conversation + one message
 * Body: { subject?, content, audienceRole?, userIds? }
 */
router.post(
  "/broadcast",
  requireRole([Role.ADMIN, Role.SUPER_ADMIN]),
  legacyValidate({ body: M.BroadcastBodySchema }, { message: "Please check the announcement (subject up to 200, message up to 10,000 characters)." }),
  adminBroadcast
);

export default router;