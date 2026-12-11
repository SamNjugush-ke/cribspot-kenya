// backend/src/modules/finance/payNowMoney.service.ts — W6 (A-55, spec §3): money after a pay-now booking is paid.
//
//  - Release (timer, single runner): at `releaseAt` a booking's pending host share moves 2000 → 2100 and its pending
//    fee 2500 → 4100 (with the fee's cash 1100 → 1200). Only bookings not in dispute; a released booking is marked
//    by a compare-and-set on `releasedAt`, so it is released once. A host debt (1300) is netted from what is released.
//  - Refund of a collected booking (cancellation, or an admin decision): the refund comes from funds CribSpot holds.
//    Before release: the pending host share and fee shrink, the fee recomputed (booking's fee-schedule snapshot) on
//    what the host keeps; Cr 2300 refund payable. After release: the fee part comes back from 4100, the host part
//    from the host's available balance, and any shortfall becomes host debt on 1300 (CribSpot fronts it from 1200).
//  - Refund queue: an admin sends the money by hand, then "Mark refunded" after a review step; 2300/2400 → 1100,
//    M-PESA charges to 5000/1200 when CribSpot bears them. The guest then confirms (or it is auto-confirmed).
import { Prisma, RefundSource, ReservationStatus as S } from "@prisma/client";
import type { Request } from "express";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { logger } from "../../lib/logger";
import { auditLog } from "../../utils/audit";
import { balanceOf, postTransaction, reservationShare, ledgerDbError, type Line } from "../ledger/ledger.service";
import { computeFee } from "../fees/fees.service";
import { getRules } from "../settings/platformRules";
import { enqueue } from "../stays/outbox";
import { chargesText } from "./wallet.service";

type Tx = Prisma.TransactionClient;
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

/** A signed move on an account: positive → debit, negative → credit, zero → nothing. */
function move(line: Omit<Line, "debit" | "credit">, amount: number): Line[] {
  if (!amount) return [];
  return [{ ...line, ...(amount > 0 ? { debit: amount } : { credit: -amount }) }];
}

type Booking = { id: string; code: string; hostId: string; guestId: string; totalKes: number; feeScheduleId: string | null; releasedAt: Date | null; collectedViaCribSpot: boolean };

/** What CribSpot still holds for a booking: its pending host share (2000) and pending fee (2500). */
export async function heldFor(tx: Tx | typeof prisma, reservationId: string) {
  const [net, fee] = await Promise.all([reservationShare(tx, "2000", reservationId), balanceOf(tx, { code: "2500", reservationId })]);
  return { net, fee, total: net + fee };
}

/** The phone a booking was paid from (refunds go back to it). */
async function payerPhone(tx: Tx, reservationId: string) {
  const sp = await tx.stayPayment.findFirst({ where: { reservationId, status: "SUCCESS", disposition: "BOOKING" }, orderBy: { completedAt: "desc" } });
  return sp?.phone ?? null;
}

/**
 * Refund `refundKes` of a collected booking to its guest, inside the caller's transaction. Posts the ledger and
 * creates the refund-queue item. Throws REFUND_TOO_LARGE when the refund is more than the booking's money CribSpot
 * has kept for it. Returns the item (or null for a zero refund).
 */
export async function refundCollectedTx(tx: Tx, r: Booking, refundKes: number, source: RefundSource, actorId: string | null, why: string) {
  if (!r.collectedViaCribSpot) throw new DomainError("NOT_COLLECTED", 409, "This booking was not paid through CribSpot.");
  if (!Number.isInteger(refundKes) || refundKes < 0) throw new DomainError("VALIDATION_ERROR", 400, "The refund is a whole number of KES.");
  if (refundKes === 0) return null;
  const schedule = r.feeScheduleId ? await tx.feeSchedule.findUnique({ where: { id: r.feeScheduleId } }) : null;
  const feeOn = (amount: number) => (schedule ? computeFee(schedule, amount) : 0);
  const lines: Line[] = [];

  if (!r.releasedAt) {
    const held = await heldFor(tx, r.id);
    if (refundKes > held.total) throw new DomainError("REFUND_TOO_LARGE", 400, `The refund cannot be more than the ${kes(held.total)} CribSpot holds for this booking.`);
    const kept = held.total - refundKes;
    const newFee = feeOn(kept);
    const newNet = kept - newFee;
    lines.push(...move({ code: "2000", hostId: r.hostId, forReservationId: r.id }, held.net - newNet));
    lines.push(...move({ code: "2500", reservationId: r.id }, held.fee - newFee));
  } else {
    // After release: what this booking released to the host (2100) and to fee revenue (4100), net of earlier refunds.
    const [hostReleased, feeReleased] = await Promise.all([reservationShare(tx, "2100", r.id), reservationShare(tx, "4100", r.id)]);
    const keptBefore = hostReleased + feeReleased;
    if (refundKes > keptBefore) throw new DomainError("REFUND_TOO_LARGE", 400, `The refund cannot be more than the ${kes(keptBefore)} this booking earned.`);
    const feeBack = Math.max(0, feeReleased - feeOn(keptBefore - refundKes));
    const hostShare = refundKes - feeBack;
    await tx.$executeRaw`SELECT 1 FROM "HostWallet" WHERE "hostId" = ${r.hostId} FOR UPDATE`;
    const available = await balanceOf(tx, { code: "2100", hostId: r.hostId });
    const take = Math.min(hostShare, available);
    const shortfall = hostShare - take;
    lines.push(...move({ code: "4100", forReservationId: r.id }, feeBack));
    lines.push(...move({ code: "1100", forReservationId: r.id }, feeBack + shortfall));
    lines.push(...move({ code: "1200" }, -(feeBack + shortfall)));
    lines.push(...move({ code: "2100", hostId: r.hostId, forReservationId: r.id }, take));
    lines.push(...move({ code: "1300", hostId: r.hostId, forReservationId: r.id }, shortfall));
    if (shortfall) {
      await enqueue(tx, [{ key: `debt:${r.id}:${Date.now()}`, userId: r.hostId, title: "Your earnings balance is negative", body: `A refund of ${kes(refundKes)} on booking ${r.code} was more than your available earnings. ${kes(shortfall)} is owed to CribSpot and is taken from your next earnings; withdrawals are paused until then.`, link: "/dashboard/lister/earnings" }]);
    }
  }
  lines.push({ code: "2300", reservationId: r.id, credit: refundKes });

  const item = await tx.refundPayout.create({ data: { reservationId: r.id, guestId: r.guestId, phone: await payerPhone(tx, r.id), amountKes: refundKes, source, reason: why } });
  await postTransaction(tx, { kind: r.releasedAt ? "REFUND_DUE_AFTER_RELEASE" : "REFUND_DUE", reservationId: r.id, refundPayoutId: item.id, actorId, memo: `${source} · booking ${r.code}`, lines });
  return item;
}

/* ------------------------------------ release ------------------------------------ */

const NOT_RELEASABLE: S[] = [S.REQUESTED, S.AWAITING_PAYMENT, S.PAYMENT_SUBMITTED, S.DISPUTED];

/** Releases one booking (compare-and-set on releasedAt). Returns the amount made available, or null if not released. */
export async function releaseOne(reservationId: string, now = new Date()): Promise<number | null> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.reservation.updateMany({
      where: { id: reservationId, collectedViaCribSpot: true, releasedAt: null, releaseAt: { lte: now }, status: { notIn: NOT_RELEASABLE } },
      data: { releasedAt: now },
    });
    if (claimed.count !== 1) return null;
    const r = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId }, include: { listing: { select: { title: true } } } });
    const held = await heldFor(tx, r.id);
    if (held.total > 0) {
      await postTransaction(tx, {
        kind: "EARNINGS_RELEASED",
        idempotencyKey: `release:${r.id}`,
        reservationId: r.id,
        memo: `Booking ${r.code}`,
        lines: [
          ...move({ code: "2000", hostId: r.hostId, forReservationId: r.id }, held.net),
          ...move({ code: "2100", hostId: r.hostId, forReservationId: r.id }, -held.net),
          ...move({ code: "2500", reservationId: r.id }, held.fee),
          ...move({ code: "4100", forReservationId: r.id }, -held.fee),
          ...move({ code: "1200" }, held.fee),
          ...move({ code: "1100", forReservationId: r.id }, -held.fee),
        ],
      });
      // A host debt (1300) is netted from what becomes available.
      const debt = await balanceOf(tx, { code: "1300", hostId: r.hostId });
      const available = await balanceOf(tx, { code: "2100", hostId: r.hostId });
      const settle = Math.min(debt, available);
      if (settle > 0)
        await postTransaction(tx, {
          kind: "HOST_DEBT_NETTED",
          reservationId: r.id,
          memo: `Debt netted from booking ${r.code}`,
          lines: [
            { code: "2100", hostId: r.hostId, debit: settle },
            { code: "1300", hostId: r.hostId, credit: settle },
            { code: "1200", debit: settle },
            { code: "1100", credit: settle },
          ],
        });
      if (held.net > 0)
        await enqueue(tx, [{ key: `release:${r.id}`, userId: r.hostId, title: "Earnings available", body: `${kes(held.net)} from booking ${r.code} (${r.listing.title}) is now available to withdraw${settle ? `; ${kes(settle)} went to the amount you owed CribSpot` : ""}.`, link: "/dashboard/lister/earnings" }]);
    }
    return held.net;
  });
}

/** Timer job: releases every booking whose release time has passed. */
export async function releaseDueEarnings(now = new Date(), limit = 200) {
  const due = await prisma.reservation.findMany({
    where: { collectedViaCribSpot: true, releasedAt: null, releaseAt: { lte: now }, status: { notIn: NOT_RELEASABLE } },
    select: { id: true },
    orderBy: { releaseAt: "asc" },
    take: limit,
  });
  let released = 0;
  for (const d of due) {
    try {
      if ((await releaseOne(d.id, now)) !== null) released++;
    } catch (e) {
      logger.error({ reservationId: d.id, err: (e as Error)?.name }, "[release] failed");
    }
  }
  if (due.length) logger.info({ due: due.length, released }, "[release] run");
  return { due: due.length, released };
}

/* ---------------------------------- refund queue ---------------------------------- */

export type MarkPaidInput = { reference: string; amountSentKes: number; sentAt: string; chargesKes?: number; confirm: boolean };

/**
 * Mark a refund-queue item paid (after the admin sent the money by hand and ticked the review). The amount sent
 * must equal the amount due (less M-PESA charges when CribSpot does not bear them); the reference is unique; an
 * admin cannot refund themselves. Posts 2300/2400 → 1100 (+ charges 5000/1200). Linked bookings then ask the
 * guest to confirm receipt (auto after the setting).
 */
export async function markRefundPaid(req: Request, id: string, input: MarkPaidInput) {
  const adminId = req.user!.id;
  if (input.confirm !== true) throw new DomainError("CONFIRMATION_REQUIRED", 400, "Tick the confirmation after checking the details.");
  const rules = await getRules();
  const charges = input.chargesKes ?? 0;
  const out = await prisma
    .$transaction(async (tx) => {
      const item = await tx.refundPayout.findUnique({ where: { id } });
      if (!item) throw new DomainError("NOT_FOUND", 404, "Refund not found.");
      if (item.status !== "DUE") throw new DomainError("ALREADY_PAID", 409, "This refund is already marked paid.");
      if (item.guestId === adminId) throw new DomainError("SELF_PROCESSING", 403, "You cannot process a refund to your own account.");
      const expected = rules.payments.cribspotBearsMpesaCharges ? item.amountKes : item.amountKes - charges;
      if (input.amountSentKes !== expected) throw new DomainError("AMOUNT_MISMATCH", 400, `The amount sent must be ${kes(expected)}.`);
      const claimed = await tx.refundPayout.updateMany({
        where: { id, status: "DUE" },
        data: { status: "PAID", reference: input.reference, amountSentKes: rules.payments.cribspotBearsMpesaCharges ? input.amountSentKes : item.amountKes, chargesKes: charges, sentAt: new Date(input.sentAt), processedById: adminId, paidAt: new Date() },
      });
      if (claimed.count !== 1) throw new DomainError("ALREADY_PAID", 409, "This refund is already marked paid.");
      const liability = item.source === "SUSPENSE" ? { code: "2400" as const, forReservationId: item.reservationId ?? undefined } : { code: "2300" as const, reservationId: item.reservationId! };
      await postTransaction(tx, {
        kind: "REFUND_PAID",
        idempotencyKey: `refund-paid:${item.id}`,
        reservationId: item.reservationId ?? undefined,
        refundPayoutId: item.id,
        actorId: adminId,
        memo: `Reference ${input.reference}`,
        lines: [
          { ...liability, debit: item.amountKes },
          { code: "1100", credit: item.amountKes, forReservationId: item.reservationId ?? undefined },
          ...(charges && rules.payments.cribspotBearsMpesaCharges ? [{ code: "5000" as const, debit: charges }, { code: "1200" as const, credit: charges }] : []),
        ],
      });
      if (item.reservationId && item.source !== "SUSPENSE") {
        const r = await tx.reservation.findUniqueOrThrow({ where: { id: item.reservationId }, include: { listing: { select: { title: true } } } });
        const now = new Date();
        const autoAt = new Date(now.getTime() + rules.bnb.timing.refundAutoConfirmDays * 86_400_000);
        if (r.status === S.CANCELLATION_REFUND_PENDING)
          await tx.reservation.update({ where: { id: r.id }, data: { reversalReference: input.reference, refundPendingSince: now, refundAutoConfirmAt: autoAt, version: { increment: 1 } } });
        await tx.reservationEvent.create({ data: { reservationId: r.id, type: "REFUND_SENT_BY_CRIBSPOT", actorType: "ADMIN", actorId: adminId, metadata: { amountKes: item.amountKes, refundPayoutId: item.id } } });
        await enqueue(tx, [{ key: `refund-paid:${item.id}`, userId: r.guestId, title: "Refund sent — did you receive it?", body: `CribSpot sent your refund of ${kes(item.amountKes)} (reference ${input.reference}) for booking ${r.code}.${chargesText(rules.payments.cribspotBearsMpesaCharges, charges, item.amountKes)} Open your trip and answer "Yes, I received it" or "No, it has not arrived".`, link: `/trips/${r.code}` }]);
      } else if (item.guestId) {
        await enqueue(tx, [{ key: `refund-paid:${item.id}`, userId: item.guestId, title: "Refund sent", body: `CribSpot sent back ${kes(item.amountKes)} (reference ${input.reference}).${chargesText(rules.payments.cribspotBearsMpesaCharges, charges, item.amountKes)}`, link: "/dashboard/trips" }]);
      }
      return item;
    })
    .catch((e) => {
      if ((e as { code?: string }).code === "P2002") throw new DomainError("DUPLICATE_REFERENCE", 409, "This reference is already recorded on another payout.");
      throw ledgerDbError(e) ?? e;
    });
  await auditLog(req, { action: "REFUND_MARKED_PAID", targetType: "REFUND_PAYOUT", targetId: id, metadata: { amountKes: out.amountKes, source: out.source, reservationId: out.reservationId, chargesKes: charges } });
  return prisma.refundPayout.findUniqueOrThrow({ where: { id } });
}
