// backend/src/controllers/message.controller.ts
import { Request, Response } from "express";
import { sendListingEnquiry } from "../modules/messaging/listingEnquiry.service";
import prisma from "../utils/prisma";
import { ConversationType, ParticipantRole, Role } from "@prisma/client";
import { emitToConversation, emitToUsers } from "../socket/server";
import { unreadByConversation, unreadTotal } from "../modules/messaging/unread";
import { serverError } from "../lib/http/serverError";
import { canStartDirect, NOT_ALLOWED_MESSAGE } from "../modules/messaging/messagingRules";

/**
 * Communication module v2
 * - DIRECT: two-way messages between users
 * - BROADCAST: one-way admin announcements (rendered as Notifications)
 *
 * NOTE: We enforce "no replies" for BROADCAST:
 *   Only ADMIN/SUPER_ADMIN can post messages into BROADCAST threads.
 */

function now() {
  return new Date();
}

function isAdminRole(role?: any) {
  const r = String(role || "").toUpperCase();
  return r === "ADMIN" || r === "SUPER_ADMIN";
}

async function ensureDirectThread(a: string, b: string, subject?: string) {
  // Find DIRECT with exactly a & b (2 participants)
  const existing = await prisma.conversation.findFirst({
    where: {
      type: ConversationType.DIRECT,
      participants: { some: { userId: a } },
      AND: [{ participants: { some: { userId: b } } }],
    },
    include: { participants: true },
    orderBy: { updatedAt: "desc" },
  });

  if (existing && existing.participants.length === 2) return existing;

  return prisma.conversation.create({
    data: {
      type: ConversationType.DIRECT,
      subject: subject || null,
      participants: {
        create: [
          { userId: a, role: ParticipantRole.MEMBER },
          { userId: b, role: ParticipantRole.MEMBER },
        ],
      },
    },
  });
}

/**
 * GET /api/messages/threads?type=DIRECT|BROADCAST
 * - DIRECT: inbox threads
 * - BROADCAST: user notifications
 */
export const listThreads = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const type = String(req.query.type || "DIRECT").toUpperCase();
    const convoType =
      type === "BROADCAST" ? ConversationType.BROADCAST : ConversationType.DIRECT;

    const threads = await prisma.conversation.findMany({
      where: {
        type: convoType,
        participants: { some: { userId } },
      },
      orderBy: { updatedAt: "desc" },
      include: {
        participants: {
          include: {
            user: { select: { id: true, name: true, email: true, role: true } },
          },
        },
        messages: { orderBy: { sentAt: "desc" }, take: 1 },
      },
      take: 100,
    });

    // T-046: one aggregate query for every thread's unread count (was two queries per thread).
    const unread = await unreadByConversation(userId, convoType);
    res.json(threads.map((t) => ({ ...t, unread: unread.get(t.id) ?? 0 })));
  } catch (err) {
    serverError(res, "Failed to load threads", err);
  }
};

/**
 * GET /api/messages/unread-count?type=DIRECT|BROADCAST
 */
export const userUnreadCount = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const type = String(req.query.type || "DIRECT").toUpperCase();
    const convoType =
      type === "BROADCAST" ? ConversationType.BROADCAST : ConversationType.DIRECT;

    res.json({ unread: await unreadTotal(userId, convoType) });
  } catch (err) {
    serverError(res, "Failed to compute unread", err);
  }
};

export const THREAD_PAGE = 50;

/**
 * GET /api/messages/threads/:id?before=<messageId>&limit=<1..100>
 * Participant-only read. W5 CF-5: the NEWEST messages (default 50), oldest first, with `hasMore`;
 * `before` pages back through older messages (before: the oldest 200, so long threads lost their newest).
 */
export const getThread = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const { id } = req.params;

    const part = await prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId: id, userId } },
    });
    if (!part) return res.status(403).json({ message: "Not a participant" });

    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || THREAD_PAGE));
    const beforeId = typeof req.query.before === "string" ? req.query.before : undefined;
    let before: Date | undefined;
    if (beforeId) {
      const anchor = await prisma.message.findFirst({ where: { id: beforeId, conversationId: id }, select: { sentAt: true } });
      if (!anchor) return res.status(400).json({ message: "Unknown message." });
      before = anchor.sentAt;
    }
    const convo = await prisma.conversation.findUnique({
      where: { id },
      include: {
        participants: {
          include: {
            user: { select: { id: true, name: true, email: true, role: true } },
          },
        },
        property: { select: { id: true, title: true } },
        stayListing: { select: { id: true, slug: true, title: true } },
        reservation: { select: { id: true, code: true, guestId: true, hostId: true } },
      },
    });
    const page = await prisma.message.findMany({
      where: { conversationId: id, ...(before ? { sentAt: { lt: before } } : {}) },
      orderBy: [{ sentAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const hasMore = page.length > limit;
    res.json({ ...convo, messages: page.slice(0, limit).reverse(), hasMore });
  } catch (err) {
    serverError(res, "Failed to load thread", err);
  }
};

/**
 * POST /api/messages/threads/:id/messages
 * body: { content }
 *
 * - DIRECT: allowed for participants
 * - BROADCAST: ONLY admins can post (no replies from recipients)
 */
export const postMessageToThread = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    const role = req.user?.role;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const { id } = req.params;
    const { content } = req.body as { content?: string };

    if (!content || !content.trim()) {
      return res.status(400).json({ message: "content required" });
    }

    const part = await prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId: id, userId } },
      include: { conversation: true },
    });
    if (!part) return res.status(403).json({ message: "Not a participant" });

    if (part.conversation.type === ConversationType.BROADCAST && !isAdminRole(role)) {
      return res.status(403).json({ message: "Broadcasts cannot be replied to." });
    }

    // receiverId is legacy; for DIRECT we set "the other participant", else senderId
    let receiverId = userId;
    if (part.conversation.type === ConversationType.DIRECT) {
      const other = await prisma.conversationParticipant.findFirst({
        where: { conversationId: id, userId: { not: userId } },
        select: { userId: true },
      });
      receiverId = other?.userId ?? userId;
    }

    const msg = await prisma.message.create({
      data: {
        conversationId: id,
        senderId: userId,
        receiverId,
        content: content.trim(),
      },
    });

    await prisma.conversation.update({
      where: { id },
      data: { updatedAt: now() },
    });

    // Current participants only, re-checked from the database (T-023).
    await emitToConversation(id, "msg:new", { conversationId: id, message: msg });
    res.status(201).json(msg);
  } catch (err) {
    serverError(res, "Failed to send message", err);
  }
};

/**
 * POST /api/messages/threads/:id/read
 */
export const markThreadRead = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const { id } = req.params;

    const part = await prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: id, userId } },
      data: { lastReadAt: now() },
    });

    emitToUsers([userId], "msg:read", { conversationId: id, userId });
    res.json({ ok: true, lastReadAt: part.lastReadAt });
  } catch (err) {
    serverError(res, "Failed to mark read", err);
  }
};

/**
 * POST /api/messages/start-direct
 * body: { email, subject? }
 * Validates recipient by email (no hints) and opens/creates DIRECT convo.
 */
export const startDirectByEmail = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const { email, subject } = req.body as { email?: string; subject?: string };
    const toEmail = String(email || "").trim().toLowerCase();
    if (!toEmail) return res.status(400).json({ message: "email required" });

    const target = await prisma.user.findUnique({
      where: { email: toEmail },
      select: { id: true, role: true },
    });
    if (!target?.id) return res.status(404).json({ message: "No such user" });

    if (target.id === userId) return res.status(400).json({ message: "Cannot message yourself" });

    // W5 CF-5: the messaging matrix — no conversation with an arbitrary user outside a listing, booking or support context.
    const decision = await canStartDirect({ id: userId, role: req.user?.role }, target);
    if (!decision.allowed) return res.status(403).json({ message: NOT_ALLOWED_MESSAGE, code: "MESSAGING_NOT_ALLOWED" });

    const convo = decision.existingId ? { id: decision.existingId } : await ensureDirectThread(userId, target.id, subject);

    const full = await prisma.conversation.findUnique({
      where: { id: convo.id },
      include: {
        participants: { include: { user: { select: { id: true, name: true, email: true, role: true } } } },
        messages: { orderBy: { sentAt: "asc" }, take: 200 },
      },
    });

    res.status(201).json(full);
  } catch (err) {
    serverError(res, "Failed to start message", err);
  }
};

/**
 * GET /api/messages/validate-recipient?email=
 * Returns { ok: true } if exists (no hints / no suggestions).
 */
export const validateRecipientEmail = async (req: Request, res: Response) => {
  try {
    const email = String(req.query.email || "").trim().toLowerCase();
    if (!email) return res.status(400).json({ message: "email required" });

    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user?.id) return res.status(404).json({ ok: false });

    res.json({ ok: true });
  } catch (err) {
    serverError(res, "Failed to validate recipient", err);
  }
};

/**
 * POST /api/messages/broadcast  (ADMIN/SUPER_ADMIN)
 * body:
 *  - subject?
 *  - content (required)
 *  - role? (optional single role audience)
 *  - userIds? (optional array to target specific users)
 *
 * Creates a BROADCAST conversation with participants = recipients (MEMBER) + sender (ADMIN)
 * Then adds ONE message.
 */
export const adminBroadcast = async (req: Request, res: Response) => {
  try {
    const adminId = req.user?.id;
    const role = req.user?.role;
    if (!adminId) return res.status(401).json({ message: "Unauthorized" });
    if (!isAdminRole(role)) return res.status(403).json({ message: "Forbidden" });

    const body = req.body as {
      subject?: string;
      content?: string;
      audienceRole?: Role;
      userIds?: string[];
    };

    const content = String(body.content || "").trim();
    if (!content) return res.status(400).json({ message: "content required" });

    const audienceRole = body.audienceRole;
    const userIds = Array.isArray(body.userIds) ? body.userIds.filter(Boolean) : [];

    let targets: { id: string }[] = [];
    if (userIds.length > 0) {
      targets = await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true },
        take: 5000,
      });
    } else if (audienceRole) {
      targets = await prisma.user.findMany({
        where: { role: audienceRole as any },
        select: { id: true },
        take: 5000,
      });
    } else {
      // if no audience filters, default: ALL users (still capped)
      targets = await prisma.user.findMany({
        select: { id: true },
        take: 5000,
      });
    }

    // Ensure we don't add sender twice if included in targets
    const uniqueTargetIds = Array.from(new Set(targets.map((t) => t.id).filter((x) => x !== adminId)));

    const convo = await prisma.conversation.create({
      data: {
        type: ConversationType.BROADCAST,
        subject: body.subject?.trim() || "Announcement",
        participants: {
          create: [
            { userId: adminId, role: ParticipantRole.ADMIN },
            ...uniqueTargetIds.map((id) => ({ userId: id, role: ParticipantRole.MEMBER })),
          ],
        },
      },
    });

    const msg = await prisma.message.create({
      data: {
        conversationId: convo.id,
        senderId: adminId,
        receiverId: adminId, // legacy field; ignored for broadcast
        content,
      },
    });

    // T-046: only the recipients are told, under the event name the web app listens for
    // (before: `broadcast:new` to every connected socket, which no client handled).
    emitToUsers(uniqueTargetIds, "msg:broadcast", { conversationId: convo.id, messageId: msg.id });

    res.status(201).json({ id: convo.id, recipients: uniqueTargetIds.length });
  } catch (err) {
    serverError(res, "Broadcast failed", err);
  }
};

// ADD THIS EXPORT in backend/src/controllers/message.controller.ts
export const validateRecipient = async (req: Request, res: Response) => {
  try {
    const email = String(req.query.email || "").trim().toLowerCase();
    if (!email) return res.status(400).json({ message: "email is required" });

    // T-032 (R-H3): answers only whether a conversation can be started; never the recipient's
    // name, role or id (POST /api/messages/start-direct creates the thread by email).
    const meId = req.user?.id;
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });

    if (!user) return res.status(404).json({ ok: false, message: "No user found with that email. Please confirm the address and try again." });
    if (meId && user.id === meId)
      return res.status(400).json({ ok: false, message: "You cannot message yourself." });

    return res.json({ ok: true });
  } catch (err: any) {
    return serverError(res, "Failed to validate recipient", err);
  }
};
/**
 * POST /api/messages/threads  { propertyId, content }  (R-M25)
 * A signed-in visitor's enquiry from a listing page. The recipient is the listing's lister
 * (any client-sent `toUserId` is ignored); the listing must be published.
 */
export const startListingEnquiry = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });
    const { propertyId, content } = req.body as { propertyId: string; content: string };
    const r = await sendListingEnquiry({ senderId: userId, propertyId, content });
    if (r.kind === "LISTING_NOT_FOUND") return res.status(404).json({ message: "This listing is no longer available." });
    if (r.kind === "OWN_LISTING") return res.status(400).json({ message: "You cannot send an enquiry about your own listing." });
    return res.status(201).json({ conversationId: r.conversationId, message: r.message });
  } catch {
    res.status(500).json({ message: "Failed to send message" });
  }
};
