// backend/src/modules/messaging/messagingRules.ts — W5 CF-5: who may start a direct conversation with whom.
//
// The messaging matrix (also in CLAUDE.md §12 / §17):
//   - guest ↔ host: the reservation conversation, opened by the booking request (stays module);
//   - customer ↔ lister: the listing conversation, opened by an enquiry from a published listing (R-M25);
//   - lister ↔ CribSpot support: support tickets (/api/support; listers open them, ADMIN/SUPER_ADMIN answer);
//   - CribSpot staff (ADMIN, SUPER_ADMIN) → anyone, and anyone → staff: direct conversations by email;
//   - admin announcements → recipients (one-way, no replies).
// Anyone else (for example a customer or an agent writing to an arbitrary user by email) may only reopen a
// conversation they already share with that person in a listing or booking context; otherwise 403.
import { ConversationType } from "@prisma/client";
import prisma from "../../utils/prisma";

export const STAFF_ROLES = ["ADMIN", "SUPER_ADMIN"] as const;
export const isStaff = (role?: string | null) => (STAFF_ROLES as readonly string[]).includes(String(role ?? "").toUpperCase());

export type StartDecision = { allowed: true; existingId?: string } | { allowed: false };

/** May `sender` start (or reopen) a direct conversation with `target`? Roles come from the database. */
export async function canStartDirect(sender: { id: string; role?: string | null }, target: { id: string; role?: string | null }): Promise<StartDecision> {
  if (isStaff(sender.role) || isStaff(target.role)) return { allowed: true };
  const shared = await prisma.conversation.findFirst({
    where: {
      type: ConversationType.DIRECT,
      AND: [{ participants: { some: { userId: sender.id } } }, { participants: { some: { userId: target.id } } }],
      OR: [{ propertyId: { not: null } }, { reservationId: { not: null } }, { stayListingId: { not: null } }],
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  return shared ? { allowed: true, existingId: shared.id } : { allowed: false };
}

export const NOT_ALLOWED_MESSAGE = "You can message a lister from their listing, a host from your booking, or CribSpot support.";

/** Staff user ids (for support-ticket live updates). */
export async function staffIds(): Promise<string[]> {
  const rows = await prisma.user.findMany({ where: { role: { in: [...STAFF_ROLES] }, isBanned: false }, select: { id: true } });
  return rows.map((r) => r.id);
}
