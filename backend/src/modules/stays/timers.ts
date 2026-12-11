// backend/src/modules/stays/timers.ts — the BnB timers job (A-49 §17.4–§17.7). Runs every minute under the
// single-runner lock (T-014, `job:bnb-timers`). Every action is a compare-and-set transition or an
// idempotent conditional update, so re-runs and overlapping runs change nothing twice.
import { Prisma, ReservationActor, ReservationStatus as S, StayPaymentMode } from "@prisma/client";
import prisma from "../../utils/prisma";
import { logger } from "../../lib/logger";
import { bnbConfig } from "./bnbFlag";
import { enqueue } from "./outbox";
import { toDate, todayNairobi } from "./pricing";
import { dispatchOutbox } from "./notify";
import { cas, complete, expire, loadReservation, recordEvent, reservationNotes } from "./reservation.service";

/**
 * W5b (SC-21): the refund auto-confirm and "did the guest pay?" delays are settings snapshotted on the reservation
 * (refundAutoConfirmAt, paymentOutcomeDueAt). Reservations from before W5b have no snapshot: they keep the
 * 7 days that applied when their window started.
 */
export const LEGACY_DELAY_MS = 7 * 86_400_000;
const BATCH = 200;

export type TimerSummary = { expired: number; overdueNotified: number; refundsAutoConfirmed: number; completed: number; outcomesAuto: number; hostsFlagged: number; notificationsSent: number };

const isStateChanged = (e: unknown) => (e as { code?: string })?.code === "STATE_CHANGED";

/** Runs one step per reservation; a reservation changed by someone else in the meantime is skipped. */
async function each(ids: string[], fn: (id: string) => Promise<boolean>) {
  let n = 0;
  for (const id of ids) {
    try {
      if (await fn(id)) n += 1;
    } catch (e) {
      if (!isStateChanged(e)) logger.warn({ err: { name: (e as Error)?.name, code: (e as { code?: string })?.code } }, "[bnb-timers] step failed");
    }
  }
  return n;
}

export async function runBnbTimers(now = new Date()): Promise<TimerSummary> {
  const summary: TimerSummary = { expired: 0, overdueNotified: 0, refundsAutoConfirmed: 0, completed: 0, outcomesAuto: 0, hostsFlagged: 0, notificationsSent: 0 };

  // 1. Unanswered requests and unpaid acceptances past their stored deadlines → EXPIRED, dates freed, both notified.
  const due = await prisma.reservation.findMany({
    where: { OR: [{ status: S.REQUESTED, holdExpiresAt: { lte: now } }, { status: S.AWAITING_PAYMENT, paymentDueAt: { lte: now } }] },
    select: { id: true },
    take: BATCH,
  });
  summary.expired = await each(due.map((d) => d.id), (id) => expire(id, now));

  // 2. Overdue payment confirmations: the host is "not taking bookings" (derived); tell them once.
  const overdue = await prisma.reservation.findMany({ where: { status: S.PAYMENT_SUBMITTED, hostConfirmDueAt: { lt: now } }, include: { listing: { select: { title: true } } }, take: BATCH });
  for (const r of overdue) {
    const before = await prisma.notificationOutbox.count({ where: { dedupeKey: { startsWith: `res:${r.id}:overdue:` } } });
    if (before) continue;
    await prisma.$transaction((tx) => enqueue(tx, reservationNotes(r, "overdue", undefined, ["You are not taking bookings", "A guest's payment is waiting for your confirmation. Confirm or decline it to take bookings again."])));
    summary.overdueNotified += 1;
  }

  // 3. Refunds not confirmed by the guest by their stored auto-confirm date → recorded as received.
  const refunds = await prisma.reservation.findMany({
    where: {
      status: S.CANCELLATION_REFUND_PENDING,
      OR: [{ refundAutoConfirmAt: { lte: now } }, { refundAutoConfirmAt: null, refundPendingSince: { lte: new Date(now.getTime() - LEGACY_DELAY_MS) } }],
    },
    select: { id: true },
    take: BATCH,
  });
  summary.refundsAutoConfirmed = await each(refunds.map((r) => r.id), (id) =>
    prisma.$transaction(async (tx) => {
      const r = await loadReservation(tx, id);
      // A-53: → REFUNDED; `cancelledBy` / `cancelFinalStatus` keep who cancelled.
      await cas(tx, r, [S.CANCELLATION_REFUND_PENDING], S.REFUNDED, { refundConfirmedAt: now, refundAutoConfirmed: true });
      await recordEvent(tx, r, "REFUND_AUTO_CONFIRMED", S.REFUNDED, ReservationActor.SYSTEM, null);
      await enqueue(tx, reservationNotes(r, "refund-auto", ["Refund recorded as received", "No answer came in time, so the refund is recorded as received."], ["Refund recorded as received", "The guest did not answer in time, so the refund is recorded as received."]));
      return true;
    })
  );

  // 4. Completion after the checkout date-time (Nairobi).
  const ending = await prisma.reservation.findMany({ where: { status: S.CONFIRMED, checkOut: { lte: toDate(todayNairobi(now)) } }, select: { id: true }, take: BATCH });
  summary.completed = await each(ending.map((r) => r.id), (id) => complete(id, now));

  // 5. "Did the guest pay?" unanswered by its stored due date → PAYMENT_UNCONFIRMED_BY_HOST.
  const { count } = await prisma.reservation.updateMany({
    where: {
      status: S.COMPLETED,
      paymentMode: { not: StayPaymentMode.PAY_NOW },
      paymentOutcome: null,
      OR: [{ paymentOutcomeDueAt: { lte: now } }, { paymentOutcomeDueAt: null, completedAt: { lte: new Date(now.getTime() - LEGACY_DELAY_MS) } }],
    },
    data: { paymentOutcome: "PAYMENT_UNCONFIRMED_BY_HOST", paymentOutcomeAt: now, version: { increment: 1 } },
  });
  summary.outcomesAuto = count;

  // 6. Host-side cancellations: N in D days (SystemSetting) → admin review queue (flag set once).
  const { count: n, days } = (await bnbConfig()).hostCancellationReview;
  const since = new Date(now.getTime() - days * 86_400_000);
  const rows = await prisma.$queryRaw<{ hostId: string; c: bigint }[]>(Prisma.sql`
    SELECT r."hostId", COUNT(*)::bigint AS c FROM "ReservationEvent" e JOIN "Reservation" r ON r."id" = e."reservationId"
    WHERE e."actorType" = 'HOST' AND e."createdAt" >= ${since} AND (e."metadata"->>'hostCancellation') = 'true'
    GROUP BY r."hostId" HAVING COUNT(*) >= ${n}`);
  if (rows.length) {
    const flagged = await prisma.user.updateMany({ where: { id: { in: rows.map((r) => r.hostId) }, hostReviewFlaggedAt: null }, data: { hostReviewFlaggedAt: now } });
    summary.hostsFlagged = flagged.count;
  }

  // 7. Send what the transitions queued (in-app + email); retried next run on failure.
  summary.notificationsSent = (await dispatchOutbox()).sent;

  if (Object.values(summary).some((v) => v > 0)) logger.info(summary, "[bnb-timers] run");
  return summary;
}

/**
 * The scheduled tick (cron every minute, `job:bnb-timers`). H-032: it runs whatever the kill switch
 * says — `FEATURE_BNB` / `SystemSetting bnb.enabled` hide BnB and refuse new requests and listings,
 * but existing reservations keep expiring, completing and notifying while BnB is off.
 */
export async function bnbTimersTick(now = new Date()) {
  return runBnbTimers(now);
}
