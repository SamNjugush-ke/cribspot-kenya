// backend/src/socket/server.ts — real-time messaging (Socket.IO), authenticated in W1-14 (T-023, R-C4).
//  - Every connection must present a valid JWT (`auth.token`, or `Authorization: Bearer …`);
//    the user is loaded from the database and must exist and not be banned.
//  - The socket joins only its own `user:<id>` room, server-side. Client-asserted user IDs
//    (the former `auth:hello`) are ignored.
//  - Conversation events go to the user rooms of the conversation's CURRENT participants,
//    re-read from the database at send time (membership re-check), so new conversations need
//    no extra join and removed participants stop receiving immediately.
import { Server, type Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import type { Server as HttpServer } from "http";
import prisma from "../utils/prisma";
import { logger } from "../lib/logger";
import { allowedWebOrigins } from "../lib/http/cors";
import { checkClaims } from "../lib/auth/freshUser";

export let io: Server;

/** Resolves the authenticated user ID of a handshake, or null (never trusts client-sent IDs). */
async function authenticate(socket: Socket): Promise<string | null> {
  const fromAuth = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
  const header = socket.handshake.headers.authorization;
  const token =
    typeof fromAuth === "string" && fromAuth
      ? fromAuth
      : typeof header === "string" && header.startsWith("Bearer ")
      ? header.slice(7).trim()
      : null;
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as { id?: unknown };
    // Exists, not banned, token not revoked (T-031).
    const fresh = await checkClaims(decoded);
    return fresh.ok ? fresh.user.id : null;
  } catch {
    return null;
  }
}

export function initSocket(server: HttpServer) {
  // Same allow-list as the HTTP API (src/lib/http/cors.ts).
  const socketOrigins = allowedWebOrigins(env);

  io = new Server(server, {
    cors: {
      origin: socketOrigins,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const userId = await authenticate(socket);
    if (!userId) return next(new Error("UNAUTHORIZED"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    socket.join(`user:${userId}`);
    logger.debug({ userId }, "[socket] connected");
  });

  return io;
}

/** Emits an event to the given users' own rooms only (T-046). */
export function emitToUsers(userIds: string[], event: string, payload: unknown) {
  if (!io || userIds.length === 0) return;
  io.to(userIds.map((id) => `user:${id}`)).emit(event, payload);
}

/**
 * Emits a conversation event to the conversation's current participants only.
 * Membership is read from the database at send time.
 */
export async function emitToConversation(conversationId: string, event: string, payload: unknown) {
  if (!io) return;
  const participants = await prisma.conversationParticipant.findMany({
    where: { conversationId },
    select: { userId: true },
  });
  if (participants.length === 0) return;
  io.to(participants.map((p) => `user:${p.userId}`)).emit(event, payload);
}
