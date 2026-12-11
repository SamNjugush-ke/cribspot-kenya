// backend/src/modules/stays/hostStatus.ts — derived host states (A-49 §17.5, §17.8).
//  - "Not taking bookings": the host has a PAYMENT_SUBMITTED reservation whose 6-hour confirmation
//    window has passed. Derived from data on every read, never a manual flag.
//  - Suspended: hostSuspendedAt set and (no end date, or the end date is in the future).
import { Prisma, ReservationStatus } from "@prisma/client";
import prisma from "../../utils/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

/** Host ids (of those given) that are NOT taking bookings right now. */
export async function hostsNotTakingBookings(hostIds: string[], now = new Date(), db: Db = prisma): Promise<Set<string>> {
  if (!hostIds.length) return new Set();
  const rows = await db.reservation.findMany({
    where: { hostId: { in: [...new Set(hostIds)] }, status: ReservationStatus.PAYMENT_SUBMITTED, hostConfirmDueAt: { lt: now } },
    select: { hostId: true },
    distinct: ["hostId"],
  });
  return new Set(rows.map((r) => r.hostId));
}

export async function overduePaymentConfirmations(hostId: string, now = new Date(), db: Db = prisma) {
  return db.reservation.findMany({
    where: { hostId, status: ReservationStatus.PAYMENT_SUBMITTED, hostConfirmDueAt: { lt: now } },
    select: { id: true, code: true, hostConfirmDueAt: true, totalKes: true },
    orderBy: { hostConfirmDueAt: "asc" },
  });
}

export function isSuspended(u: { hostSuspendedAt: Date | null; hostSuspendedUntil: Date | null }, now = new Date()): boolean {
  return !!u.hostSuspendedAt && (!u.hostSuspendedUntil || u.hostSuspendedUntil > now);
}

/** Prisma filter: hosts that are NOT suspended right now. */
export const notSuspendedHost = (now = new Date()): Prisma.UserWhereInput => ({
  OR: [{ hostSuspendedAt: null }, { hostSuspendedUntil: { not: null, lte: now } }],
});
