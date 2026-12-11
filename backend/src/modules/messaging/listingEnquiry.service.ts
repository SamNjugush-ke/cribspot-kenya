// backend/src/modules/messaging/listingEnquiry.service.ts — enquiries from a listing page (R-M25).
// A signed-in visitor's "Send message" on a listing goes into the DIRECT conversation between the
// visitor and the listing's lister that is linked to that listing (created on first use).
import { ConversationType, ListingStatus, ParticipantRole } from "@prisma/client";
import prisma from "../../utils/prisma";
import { emitToConversation } from "../../socket/server";
import { trackServer } from "../analytics/events";

export type EnquiryResult =
  | { kind: "SENT"; conversationId: string; message: { id: string; content: string; sentAt: Date } }
  | { kind: "LISTING_NOT_FOUND" }
  | { kind: "OWN_LISTING" };

export async function sendListingEnquiry(input: { senderId: string; propertyId: string; content: string }): Promise<EnquiryResult> {
  const property = await prisma.property.findUnique({
    where: { id: input.propertyId },
    select: { id: true, title: true, status: true, listerId: true },
  });
  if (!property || property.status !== ListingStatus.PUBLISHED) return { kind: "LISTING_NOT_FOUND" };
  if (property.listerId === input.senderId) return { kind: "OWN_LISTING" };

  const existing = await prisma.conversation.findFirst({
    where: {
      type: ConversationType.DIRECT,
      propertyId: property.id,
      AND: [{ participants: { some: { userId: input.senderId } } }, { participants: { some: { userId: property.listerId } } }],
    },
    select: { id: true },
    orderBy: { updatedAt: "desc" },
  });
  const conversationId =
    existing?.id ??
    (
      await prisma.conversation.create({
        data: {
          type: ConversationType.DIRECT,
          subject: property.title,
          propertyId: property.id,
          participants: {
            create: [
              { userId: input.senderId, role: ParticipantRole.MEMBER },
              { userId: property.listerId, role: ParticipantRole.MEMBER },
            ],
          },
        },
        select: { id: true },
      })
    ).id;

  const message = await prisma.message.create({
    data: { conversationId, senderId: input.senderId, receiverId: property.listerId, content: input.content.trim() },
  });
  await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  await emitToConversation(conversationId, "msg:new", { conversationId, message });
  trackServer("enquiry_sent", { service: "RENTALS", userId: input.senderId, subjectId: input.propertyId }); // W7-5
  return { kind: "SENT", conversationId, message };
}
