// backend/src/modules/stays/conversation.ts — the reservation-linked conversation between guest and host (A-49).
import { ConversationType, ParticipantRole, Prisma } from "@prisma/client";

/** The reservation conversation: guest and host, linked to the stay and the reservation (in the request's transaction). */
export async function openReservationConversation(tx: Prisma.TransactionClient, r: { id: string; code: string; guestId: string; hostId: string; listingId: string; title: string }, message?: string) {
  const c = await tx.conversation.create({
    data: {
      type: ConversationType.DIRECT,
      subject: `${r.title} · ${r.code}`.slice(0, 200),
      stayListingId: r.listingId,
      reservationId: r.id,
      participants: { create: [{ userId: r.guestId, role: ParticipantRole.MEMBER }, { userId: r.hostId, role: ParticipantRole.MEMBER }] },
    },
    select: { id: true },
  });
  if (message?.trim()) await tx.message.create({ data: { conversationId: c.id, senderId: r.guestId, receiverId: r.hostId, content: message.trim() } });
}
