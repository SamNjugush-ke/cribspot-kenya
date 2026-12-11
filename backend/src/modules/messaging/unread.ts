// T-046 (R-M7): unread counts in one SQL aggregate instead of one query per conversation.
import { ConversationType, Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

/** Unread messages (sent by others after the caller's lastReadAt) per conversation of the given type. */
export async function unreadByConversation(userId: string, type: ConversationType): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ conversationId: string; n: number }[]>(Prisma.sql`
    SELECT m."conversationId", COUNT(*)::int AS n
    FROM "Message" m
    JOIN "ConversationParticipant" cp ON cp."conversationId" = m."conversationId" AND cp."userId" = ${userId}
    JOIN "Conversation" c ON c."id" = m."conversationId"
    WHERE c."type" = ${type}::"ConversationType"
      AND m."senderId" <> ${userId}
      AND m."sentAt" > COALESCE(cp."lastReadAt", 'epoch'::timestamp)
    GROUP BY m."conversationId"`);
  return new Map(rows.map((r) => [r.conversationId, Number(r.n)]));
}

export async function unreadTotal(userId: string, type: ConversationType): Promise<number> {
  let total = 0;
  for (const n of (await unreadByConversation(userId, type)).values()) total += n;
  return total;
}
