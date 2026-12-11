// backend/src/modules/stays/reservation.service.ts — the BnB reservation engine (A-49 §17.4–§17.8).
//
// Every transition is ONE transaction: compare-and-set on (status, version) — zero rows → 409
// STATE_CHANGED — plus the calendar ledger, a ReservationEvent and the outbox rows. Dates are held by
// the ledger's exclusion constraint (SC-13); releasing outcomes deactivate the entry in the same
// transaction. CribSpot records references, refunds and outcomes; it never moves money (A-6).
import crypto from "crypto";
import { CancellationPolicy, Prisma, ReservationActor, ReservationStatus as S, StayPaymentMode, StayStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { hostsNotTakingBookings, isSuspended } from "./hostStatus";
import { enqueue, type Note } from "./outbox";
import { snapshotMethods } from "./paymentMethods";
import { nairobiInstant, priceStay, stayRange, toDate, todayNairobi, ymd } from "./pricing";
import { isOverlap } from "./public.service";
import { openReservationConversation } from "./conversation";
import { privateDetails } from "./stay.service";
import { currentRules, formatDays, formatHours, getRules } from "../settings/platformRules";
import { payNowAcceptedText, payNowSplit, stayPaymentView } from "./stayPayment.service";
import { refundCollectedTx } from "../finance/payNowMoney.service";
import { trackServer } from "../analytics/events";

type Tx = Prisma.TransactionClient;
type Res = Prisma.ReservationGetPayload<{ include: { listing: true } }> & { stayPayments?: Prisma.StayPaymentGetPayload<object>[] } & { listing: { photos?: { url: string }[] } };
/** W7f (A-66): the stay's cover photo (first by position) travels with booking data for cards and detail pages. */
export const LISTING_WITH_COVER = { include: { photos: { orderBy: { position: "asc" as const }, take: 1, select: { url: true } } } };

// W5b (SC-21): the windows, the pending-request limit, the refund/outcome delays and the policy thresholds are
// platform settings (bnb.timing, bnb.policies). Each window is computed when it starts and stored on the
// reservation, so a later settings change never moves a window already running.
const HOUR = 3_600_000;
const hoursFromNow = (now: Date, hours: number) => new Date(now.getTime() + hours * HOUR);
/** When an unanswered refund (reference recorded at `from`) is recorded as received. */
export const refundAutoConfirmAt = (from: Date) => new Date(from.getTime() + currentRules().bnb.timing.refundAutoConfirmDays * 24 * HOUR);
/** The current thresholds of a cancellation policy (snapshotted on each new request). */
export const policyTermsNow = (policy: CancellationPolicy) => currentRules().bnb.policies[policy];
type PolicyTerms = { fullRefundHours: number; laterRefundPercent: number };
export const GUEST_REASONS = ["CHANGE_OF_PLANS", "FOUND_ANOTHER_PLACE", "EMERGENCY", "HOST_ASKED", "OTHER"] as const;
export const HOST_REASONS = ["DOUBLE_BOOKED_ELSEWHERE", "PROPERTY_UNAVAILABLE", "GUEST_ASKED", "EMERGENCY", "OTHER"] as const;

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
const conflict = (code: string, message: string) => new DomainError(code, 409, message);
const stateChanged = () => conflict("STATE_CHANGED", "This reservation changed in the meantime. Refresh and try again.");

/* --------------------------------- core --------------------------------- */

function newCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  return "CS-" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/**
 * Compare-and-set: moves the reservation from one of `from` (at the version read) to `to`, with `data`.
 * Throws 409 STATE_CHANGED when someone else changed it first.
 */
async function cas(tx: Tx, r: { id: string; status: S; version: number }, from: S[], to: S | null, data: Prisma.ReservationUncheckedUpdateInput = {}) {
  if (!from.includes(r.status)) throw stateChanged();
  const { count } = await tx.reservation.updateMany({
    where: { id: r.id, status: r.status, version: r.version },
    data: { ...(data as Prisma.ReservationUncheckedUpdateManyInput), ...(to ? { status: to } : {}), version: { increment: 1 } },
  });
  if (count !== 1) throw stateChanged();
}

/** Serialises writes to one listing's calendar ledger for the rest of the transaction. */
export async function lockLedger(tx: Tx, listingId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"stay-ledger:" + listingId}))`;
}

async function releaseDates(tx: Tx, reservationId: string) {
  await tx.stayCalendarEntry.updateMany({ where: { reservationId, active: true }, data: { active: false } });
}

async function event(tx: Tx, r: { id: string; status: S }, type: string, to: S | null, actorType: ReservationActor, actorId: string | null, reason?: string | null, metadata: object = {}) {
  await tx.reservationEvent.create({ data: { reservationId: r.id, type, fromStatus: r.status, toStatus: to, actorType, actorId, reason: reason ?? null, metadata } });
}

const link = (who: "guest" | "host", r: { id: string; code: string }) => (who === "guest" ? `/trips/${r.code}` : `/host/reservations/${r.id}`);

function notes(r: { id: string; code: string; guestId: string; hostId: string; listing: { title: string } }, key: string, guest?: [string, string], host?: [string, string]): Note[] {
  const out: Note[] = [];
  if (guest) out.push({ key: `res:${r.id}:${key}`, userId: r.guestId, title: guest[0], body: `${guest[1]} (${r.listing.title}, ${r.code})`, link: link("guest", r) });
  if (host) out.push({ key: `res:${r.id}:${key}`, userId: r.hostId, title: host[0], body: `${host[1]} (${r.listing.title}, ${r.code})`, link: link("host", r) });
  return out;
}

async function load(tx: Tx | typeof prisma, id: string): Promise<Res> {
  const r = await tx.reservation.findUnique({ where: { id }, include: { listing: LISTING_WITH_COVER, stayPayments: { orderBy: { createdAt: "desc" }, take: 1 } } });
  if (!r) throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  return r;
}
async function forGuest(tx: Tx | typeof prisma, guestId: string, id: string) {
  const r = await load(tx, id);
  if (r.guestId !== guestId) throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  return r;
}
async function forHost(tx: Tx | typeof prisma, hostId: string, id: string) {
  const r = await load(tx, id);
  if (r.hostId !== hostId) throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  return r;
}

/* ---------------------------------- views ---------------------------------- */

/** Private listing details for the guest only from CONFIRMED on (§17.2, D-14). */
const GUEST_SEES_ADDRESS: S[] = [S.CONFIRMED, S.COMPLETED, S.NO_SHOW];

export function reservationView(r: Res, viewer: "GUEST" | "HOST" | "ADMIN") {
  const address = viewer !== "GUEST" || GUEST_SEES_ADDRESS.includes(r.status) || (r.status === S.DISPUTED && !!r.disputedFromStatus && GUEST_SEES_ADDRESS.includes(r.disputedFromStatus));
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    paymentMode: r.paymentMode,
    listing: { id: r.listing.id, slug: r.listing.slug, title: r.listing.title, county: r.listing.county, area: r.listing.area, approxLat: r.listing.approxLat, approxLng: r.listing.approxLng, coverPhotoUrl: r.listing.photos?.[0]?.url ?? null },
    guestId: r.guestId,
    hostId: r.hostId,
    checkIn: ymd(r.checkIn),
    checkOut: ymd(r.checkOut),
    checkInTime: r.checkInTime,
    checkOutTime: r.checkOutTime,
    nights: r.nights,
    guests: r.guests,
    price: { nightlyPriceKes: r.nightlyPriceKes, subtotalKes: r.subtotalKes, feesKes: r.feesKes, discountsKes: r.discountsKes, totalKes: r.totalKes, lines: r.chargesSnapshot },
    cancellationPolicy: r.cancellationPolicy,
    /** W5b: the policy thresholds this booking was given (snapshot at request; older bookings: the current ones). */
    policyTerms: termsOf(r) ?? policyTermsNow(r.cancellationPolicy),
    guestMessage: r.guestMessage,
    paymentReference: r.paymentReference,
    deadlines: { hostResponseBy: r.status === S.REQUESTED ? r.holdExpiresAt : null, paymentBy: r.status === S.AWAITING_PAYMENT ? r.paymentDueAt : null, hostConfirmationBy: r.status === S.PAYMENT_SUBMITTED ? r.hostConfirmDueAt : null },
    cancellation: r.cancelledAt
      ? { cancelledAt: r.cancelledAt, by: r.cancelledBy, wasPaid: r.cancelWasPaid, reversalExpected: r.cancelReversalExpected, reversalReference: r.reversalReference, reasonCode: r.cancelReasonCode, reasonText: r.cancelReasonText, refundEntitledKes: r.refundEntitledKes, refundConfirmedAt: r.refundConfirmedAt, refundAutoConfirmed: r.refundAutoConfirmed }
      : null,
    declineReason: r.declineReason,
    paymentOutcome: r.paymentOutcome,
    privateDetails: address ? privateDetails(r.listing) : null,
    /** W6 (A-55): pay now through CribSpot. Fee and host net for the host and admins only. */
    payNow: r.collectedViaCribSpot
      ? {
          collectedViaCribSpot: true,
          totalKes: r.totalKes,
          feeKes: viewer === "GUEST" ? null : r.platformFeeKes,
          hostNetKes: viewer === "GUEST" ? null : r.hostNetKes,
          releaseAt: viewer === "GUEST" ? null : r.releaseAt,
          releasedAt: viewer === "GUEST" ? null : r.releasedAt,
          latestPayment: r.stayPayments?.[0] ? stayPaymentView(r.stayPayments[0]) : null,
          paid: (r.stayPayments ?? []).some((p) => p.status === "SUCCESS" && p.disposition === "BOOKING"),
        }
      : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function listGuestReservations(guestId: string) {
  const rows = await prisma.reservation.findMany({ where: { guestId }, include: { listing: LISTING_WITH_COVER, stayPayments: { orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { createdAt: "desc" }, take: 200 });
  return rows.map((r) => reservationView(r, "GUEST"));
}
export async function getGuestReservation(guestId: string, id: string) {
  return reservationView(await forGuest(prisma, guestId, id), "GUEST");
}
export async function listHostReservations(hostId: string, status?: S) {
  const rows = await prisma.reservation.findMany({ where: { hostId, ...(status ? { status } : {}) }, include: { listing: LISTING_WITH_COVER, stayPayments: { orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { createdAt: "desc" }, take: 200 });
  return rows.map((r) => reservationView(r, "HOST"));
}
export async function getHostReservation(hostId: string, id: string) {
  return reservationView(await forHost(prisma, hostId, id), "HOST");
}

/* ---------------------------------- request ---------------------------------- */

export type RequestInput = { listingId: string; checkIn: string; checkOut: string; guests: number; message?: string };

export async function requestStay(guestId: string, idempotencyKey: string, input: RequestInput) {
  const rules = await getRules();
  const MAX_PENDING_REQUESTS = rules.bnb.timing.maxPendingRequests;
  const replay = await prisma.reservation.findUnique({ where: { guestId_idempotencyKey: { guestId, idempotencyKey } }, include: { listing: LISTING_WITH_COVER } });
  if (replay) return { replayed: true, reservation: reservationView(replay, "GUEST") };

  const guest = await prisma.user.findUnique({ where: { id: guestId }, select: { emailVerified: true, phone: true } });
  if (!guest?.emailVerified || !guest.phone) throw new DomainError("PROFILE_INCOMPLETE", 403, "Confirm your email address and add a phone number to your profile before requesting a stay.");
  const listing = await prisma.stayListing.findUnique({ where: { id: input.listingId }, include: { charges: true, host: { select: { id: true, hostSuspendedAt: true, hostSuspendedUntil: true } } } });
  if (!listing || listing.status !== StayStatus.PUBLISHED || isSuspended(listing.host)) throw new DomainError("NOT_FOUND", 404, "Stay not found.");
  if (listing.hostId === guestId) throw new DomainError("OWN_LISTING", 400, "You cannot book your own stay.");
  if ((await hostsNotTakingBookings([listing.hostId])).has(listing.hostId)) throw conflict("HOST_NOT_TAKING_BOOKINGS", "This host is not taking bookings right now.");
  const range = stayRange(input.checkIn, input.checkOut);
  if (range.nights < listing.minNights) throw new DomainError("STAY_TOO_SHORT", 400, `The minimum stay is ${listing.minNights} night${listing.minNights === 1 ? "" : "s"}.`);
  if (listing.maxNights !== null && range.nights > listing.maxNights) throw new DomainError("STAY_TOO_LONG", 400, `The maximum stay is ${listing.maxNights} nights.`);
  if (input.guests > listing.maxGuests) throw new DomainError("TOO_MANY_GUESTS", 400, `This stay sleeps at most ${listing.maxGuests} guest${listing.maxGuests === 1 ? "" : "s"}.`);
  const price = priceStay(listing.nightlyPriceKes, range.nights, listing.charges);
  const now = new Date();

  try {
    const created = await prisma.$transaction(async (tx) => {
      // One guest's requests are serialised, so the pending limit cannot be raced.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"stay-request:" + guestId}))`;
      const again = await tx.reservation.findUnique({ where: { guestId_idempotencyKey: { guestId, idempotencyKey } } });
      if (again) return { replayed: true, id: again.id };
      const pending = await tx.reservation.count({ where: { guestId, status: S.REQUESTED } });
      if (pending >= MAX_PENDING_REQUESTS) throw conflict("TOO_MANY_PENDING_REQUESTS", `You can have at most ${MAX_PENDING_REQUESTS} requests waiting for a host's answer.`);
      let r: { id: string; code: string } | null = null;
      for (let i = 0; !r && i < 5; i++) {
        try {
          r = await tx.reservation.create({
            data: {
              code: newCode(),
              listingId: listing.id,
              guestId,
              hostId: listing.hostId,
              checkIn: range.checkIn,
              checkOut: range.checkOut,
              nights: range.nights,
              guests: input.guests,
              status: S.REQUESTED,
              nightlyPriceKes: price.nightlyPriceKes,
              subtotalKes: price.subtotalKes,
              feesKes: price.feesKes,
              discountsKes: price.discountsKes,
              totalKes: price.totalKes,
              chargesSnapshot: [...price.fees.map((f) => ({ ...f, kind: "FEE" })), ...price.discounts.map((d) => ({ ...d, kind: "DISCOUNT" }))],
              cancellationPolicy: listing.cancellationPolicy,
              checkInTime: listing.checkInTime,
              checkOutTime: listing.checkOutTime,
              guestMessage: input.message ?? null,
              holdExpiresAt: hoursFromNow(now, rules.bnb.timing.hostAnswerHours),
              policyTerms: rules.bnb.policies[listing.cancellationPolicy],
              idempotencyKey,
            },
            select: { id: true, code: true },
          });
        } catch (e) {
          if ((e as { code?: string }).code === "P2002" && String((e as { meta?: { target?: unknown } }).meta?.target ?? "").includes("code")) continue;
          throw e;
        }
      }
      if (!r) throw new Error("could not allocate a reservation code");
      // Ledger writes of one listing are serialised (lock order: guest, then listing), so concurrent
      // overlapping inserts never deadlock in the exclusion check; the constraint stays the guarantee.
      await lockLedger(tx, listing.id);
      // SC-13: the hold. An overlap aborts the whole transaction (23P01 → 409 below).
      await tx.stayCalendarEntry.create({ data: { listingId: listing.id, startDate: range.checkIn, endDate: range.checkOut, kind: "RESERVATION", reservationId: r.id, createdById: guestId } });
      await tx.reservationEvent.create({ data: { reservationId: r.id, type: "REQUESTED", toStatus: S.REQUESTED, actorType: ReservationActor.GUEST, actorId: guestId } });
      const full = { ...r, guestId, hostId: listing.hostId, listing };
      await enqueue(tx, [
        ...notes(full, "requested", ["Request sent", `Your request for ${ymd(range.checkIn)} to ${ymd(range.checkOut)} was sent. The host has ${formatHours(rules.bnb.timing.hostAnswerHours)} to answer.`], ["New booking request", `A guest asked for ${ymd(range.checkIn)} to ${ymd(range.checkOut)}. Please answer within ${formatHours(rules.bnb.timing.hostAnswerHours)}.`]),
      ]);
      await openReservationConversation(tx, { id: r.id, code: r.code, guestId, hostId: listing.hostId, listingId: listing.id, title: listing.title }, input.message);
      return { replayed: false, id: r.id };
    });
    if (!created.replayed) trackServer("stay_requested", { service: "BNB", userId: guestId, subjectId: input.listingId }); // W7-5
    return { replayed: created.replayed, reservation: reservationView(await load(prisma, created.id), "GUEST") };
  } catch (e) {
    if (isOverlap(e)) throw conflict("DATES_UNAVAILABLE", "Those dates are no longer available.");
    if ((e as { code?: string }).code === "P2002") {
      const r = await prisma.reservation.findUnique({ where: { guestId_idempotencyKey: { guestId, idempotencyKey } }, include: { listing: LISTING_WITH_COVER } });
      if (r) return { replayed: true, reservation: reservationView(r, "GUEST") };
    }
    throw e;
  }
}


/* ------------------------------ host decisions ------------------------------ */

export async function accept(hostId: string, id: string, paymentMode: StayPaymentMode) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    const host = await tx.user.findUniqueOrThrow({ where: { id: hostId }, select: { hostSuspendedAt: true, hostSuspendedUntil: true } });
    if (isSuspended(host)) throw new DomainError("HOST_SUSPENDED", 403, "Your hosting is suspended. Contact support.");
    if (r.status === S.REQUESTED && r.holdExpiresAt && r.holdExpiresAt <= new Date()) throw conflict("REQUEST_EXPIRED", "This request has expired.");
    // W6 (A-55): pay now is collected by CribSpot (STK); the host's own payment methods are only for arrival/checkout.
    const payNow = paymentMode === StayPaymentMode.PAY_NOW;
    const methods = payNow ? [] : await snapshotMethods(tx, hostId);
    const now = new Date();
    const split = payNow ? await payNowSplit(tx, r) : null;
    // A KES 0 booking (A-51) is confirmed at acceptance with no payment.
    const to = payNow && r.totalKes > 0 ? S.AWAITING_PAYMENT : S.CONFIRMED;
    await cas(tx, r, [S.REQUESTED], to, {
      paymentMode,
      acceptedAt: now,
      paymentInstructions: JSON.parse(JSON.stringify(methods)),
      holdExpiresAt: null,
      ...(split ? { collectedViaCribSpot: true, platformFeeKes: split.feeKes, hostNetKes: split.hostNetKes, feeScheduleId: split.feeScheduleId, releaseAt: split.releaseAt } : {}),
      ...(to === S.AWAITING_PAYMENT ? { paymentDueAt: hoursFromNow(now, (await getRules()).bnb.timing.paymentHours) } : { confirmedAt: now }),
    });
    await event(tx, r, "ACCEPTED", to, ReservationActor.HOST, hostId, null, { paymentMode });
    await enqueue(
      tx,
      to === S.AWAITING_PAYMENT
        ? notes(r, "accepted", ["Request accepted — pay now", payNowAcceptedText(r.totalKes)], undefined)
        : notes(r, "confirmed", ["Booking confirmed", payNow ? "The host confirmed your stay. There is nothing to pay; the address and check-in details are on your trip page." : `The host confirmed your stay. Payment is made ${paymentMode === "PAY_ON_ARRIVAL" ? "on arrival" : "at checkout"}; the address and check-in details are on your trip page.`], undefined)
    );
  });
  trackServer("host_accepted", { service: "BNB", userId: hostId, subjectId: id }); // W7-5
  return getHostReservation(hostId, id);
}

export async function decline(hostId: string, id: string, reason?: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    await cas(tx, r, [S.REQUESTED], S.DECLINED, { declinedAt: new Date(), declineReason: reason ?? null, holdExpiresAt: null });
    await releaseDates(tx, r.id);
    await event(tx, r, "DECLINED", S.DECLINED, ReservationActor.HOST, hostId, reason);
    await enqueue(tx, notes(r, "declined", ["Request declined", "The host declined your request. The dates are free again."], undefined));
  });
  return getHostReservation(hostId, id);
}

/* ------------------------------ payment (pay now) ------------------------------ */

export async function submitPayment(guestId: string, id: string, reference: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forGuest(tx, guestId, id);
    // W6: the manual reference path stays only for bookings accepted before pay now went through CribSpot.
    if (r.collectedViaCribSpot) throw conflict("PAY_WITH_MPESA", "Pay this booking with M-PESA from your trip page.");
    if (r.status === S.AWAITING_PAYMENT && r.paymentDueAt && r.paymentDueAt <= new Date()) throw conflict("PAYMENT_WINDOW_CLOSED", "The time to submit the payment has passed.");
    const now = new Date();
    await cas(tx, r, [S.AWAITING_PAYMENT], S.PAYMENT_SUBMITTED, { paymentReference: reference, paymentSubmittedAt: now, paymentDueAt: null, hostConfirmDueAt: hoursFromNow(now, (await getRules()).bnb.timing.hostConfirmHours) });
    await event(tx, r, "PAYMENT_SUBMITTED", S.PAYMENT_SUBMITTED, ReservationActor.GUEST, guestId);
    await enqueue(tx, notes(r, "payment-submitted", ["Payment reference sent", `The host has ${formatHours(currentRules().bnb.timing.hostConfirmHours)} to confirm receipt.`], ["Confirm a payment", `The guest says they paid KES ${r.totalKes.toLocaleString("en-KE")} (reference ${reference}). Confirm receipt within ${formatHours(currentRules().bnb.timing.hostConfirmHours)}, or you stop taking bookings until you do.`]));
  });
  return getGuestReservation(guestId, id);
}

export async function confirmPayment(hostId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    const now = new Date();
    await cas(tx, r, [S.PAYMENT_SUBMITTED], S.CONFIRMED, { paymentConfirmedAt: now, confirmedAt: now, hostConfirmDueAt: null });
    await event(tx, r, "PAYMENT_CONFIRMED", S.CONFIRMED, ReservationActor.HOST, hostId);
    await enqueue(tx, notes(r, "confirmed", ["Booking confirmed", "The host confirmed your payment. The address and check-in details are on your trip page."], undefined));
  });
  return getHostReservation(hostId, id);
}

/** The host did not receive the payment (or will not host): records the reversal and frees the dates (§17.4). */
export async function declinePayment(hostId: string, id: string, reversalReference: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    const now = new Date();
    await cas(tx, r, [S.PAYMENT_SUBMITTED], S.CANCELLATION_REFUND_PENDING, {
      cancelledAt: now,
      cancelledBy: ReservationActor.HOST,
      cancelWasPaid: true,
      cancelReversalExpected: true,
      reversalReference,
      refundEntitledKes: r.totalKes,
      refundPendingSince: now,
      refundAutoConfirmAt: refundAutoConfirmAt(now),
      cancelFinalStatus: S.CANCELLED_BY_HOST,
      hostConfirmDueAt: null,
    });
    await releaseDates(tx, r.id);
    await event(tx, r, "PAYMENT_DECLINED", S.CANCELLATION_REFUND_PENDING, ReservationActor.HOST, hostId, null, { hostCancellation: true });
    await enqueue(tx, notes(r, "payment-declined", ["Booking cancelled — did you receive the refund?", `The host cancelled and reversed your payment of KES ${r.totalKes.toLocaleString("en-KE")} (reference ${reversalReference}). Open your trip and answer "Yes, I received it" or "No, it has not arrived".`], undefined));
  });
  return getHostReservation(hostId, id);
}

export async function recordReversal(hostId: string, id: string, reversalReference: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    if (r.collectedViaCribSpot) throw conflict("REFUNDED_BY_CRIBSPOT", "CribSpot sends this refund from the payment it holds; there is nothing for you to send.");
    if (r.reversalReference) throw conflict("REVERSAL_ALREADY_RECORDED", "A reversal reference is already recorded.");
    const at = new Date();
    await cas(tx, r, [S.CANCELLATION_REFUND_PENDING], null, { reversalReference, refundPendingSince: at, refundAutoConfirmAt: refundAutoConfirmAt(at) });
    await event(tx, r, "REVERSAL_RECORDED", null, ReservationActor.HOST, hostId);
    await enqueue(tx, notes(r, "reversal", ["Refund sent — did you receive it?", `The host sent your refund of KES ${(r.refundEntitledKes ?? r.totalKes).toLocaleString("en-KE")} (reference ${reversalReference}). Open your trip and answer "Yes, I received it" or "No, it has not arrived".`], undefined));
  });
  return getHostReservation(hostId, id);
}

/**
 * Guest confirms (or denies) receiving the refund. "Received" → REFUNDED (A-53; `cancelledBy` and
 * `cancelFinalStatus` keep who cancelled). "Not received" opens a dispute. Only once a reversal
 * reference exists: before that there is nothing to confirm.
 */
export async function refundConfirmation(guestId: string, id: string, received: boolean, statement?: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forGuest(tx, guestId, id);
    if (r.status === S.CANCELLATION_REFUND_PENDING && !r.reversalReference) throw conflict("REFUND_NOT_SENT", "The refund has not been recorded yet. You can confirm it once its reference appears here.");
    if (received) {
      await cas(tx, r, [S.CANCELLATION_REFUND_PENDING], S.REFUNDED, { refundConfirmedAt: new Date(), refundAutoConfirmed: false });
      await event(tx, r, "REFUND_CONFIRMED", S.REFUNDED, ReservationActor.GUEST, guestId);
      await enqueue(tx, notes(r, "refund-confirmed", undefined, ["Refund confirmed by the guest", `The guest confirmed receiving the refund (reference ${r.reversalReference}). The booking is now Refunded.`]));
    } else {
      if (!statement?.trim()) throw new DomainError("VALIDATION_ERROR", 400, "Tell us what happened so an admin can help.");
      await openDisputeTx(tx, r, guestId, ReservationActor.GUEST, statement.trim(), undefined, [S.CANCELLATION_REFUND_PENDING]);
    }
  });
  return getGuestReservation(guestId, id);
}

/* ---------------------------------- cancellations ---------------------------------- */

export type CancelInput = { wasPaid?: boolean; guestExpectsReversal?: boolean; reversalReference?: string; reasonCode?: string; reasonText?: string };

/**
 * Refund entitlement from the policy snapshot (§17.7). The host who cancels always owes a full refund. W5b: the
 * thresholds come from the reservation's `policyTerms` snapshot (taken at request time), else the current settings.
 */
export function refundEntitlement(policy: CancellationPolicy, totalKes: number, checkIn: Date, checkInTime: string, by: "GUEST" | "HOST", now = new Date(), terms?: PolicyTerms | null) {
  if (by === "HOST") return totalKes;
  const t = terms ?? policyTermsNow(policy);
  const hours = (nairobiInstant(checkIn, checkInTime).getTime() - now.getTime()) / HOUR;
  return hours >= t.fullRefundHours ? totalKes : Math.floor((totalKes * t.laterRefundPercent) / 100);
}
const termsOf = (r: { policyTerms: unknown }) => (r.policyTerms && typeof r.policyTerms === "object" ? (r.policyTerms as PolicyTerms) : null);

/**
 * W4-B9 (U-9): what a guest would be refunded under the policy snapshot if they cancelled now and had paid.
 * Read-only; the same rule as `cancel` (refundEntitlement). Only for bookings a guest can still cancel.
 */
export async function guestCancellationQuote(guestId: string, id: string) {
  const r = await forGuest(prisma, guestId, id);
  const cancellable: S[] = [S.REQUESTED, S.AWAITING_PAYMENT, S.PAYMENT_SUBMITTED, S.CONFIRMED];
  if (!cancellable.includes(r.status)) throw new DomainError("STATE_CHANGED", 409, "This booking can no longer be cancelled.");
  return {
    policy: r.cancellationPolicy,
    totalKes: r.totalKes,
    refundIfPaidKes: refundEntitlement(r.cancellationPolicy, r.totalKes, r.checkIn, r.checkInTime, "GUEST", new Date(), termsOf(r)),
  };
}

function reason(by: "GUEST" | "HOST", input: CancelInput) {
  const codes: readonly string[] = by === "GUEST" ? GUEST_REASONS : HOST_REASONS;
  if (!input.reasonCode || !codes.includes(input.reasonCode)) throw new DomainError("REASON_REQUIRED", 400, `Choose a reason (${codes.join(", ")}).`);
  if (input.reasonCode === "OTHER" && !input.reasonText?.trim()) throw new DomainError("REASON_REQUIRED", 400, "Describe the reason.");
}

export async function cancel(by: "GUEST" | "HOST", userId: string, id: string, input: CancelInput) {
  await prisma.$transaction(async (tx) => {
    const r = by === "GUEST" ? await forGuest(tx, userId, id) : await forHost(tx, userId, id);
    const final = by === "GUEST" ? S.CANCELLED_BY_GUEST : S.CANCELLED_BY_HOST;
    const actor = by === "GUEST" ? ReservationActor.GUEST : ReservationActor.HOST;
    const now = new Date();
    const base = { cancelledAt: now, cancelledBy: actor, cancelReasonCode: input.reasonCode ?? null, cancelReasonText: input.reasonText?.trim() || null, holdExpiresAt: null, paymentDueAt: null, hostConfirmDueAt: null };
    const meta = { hostCancellation: by === "HOST" };

    // Before any payment: the guest simply withdraws.
    if (by === "GUEST" && (r.status === S.REQUESTED || r.status === S.AWAITING_PAYMENT)) {
      await cas(tx, r, [S.REQUESTED, S.AWAITING_PAYMENT], final, { ...base, cancelWasPaid: false });
      await releaseDates(tx, r.id);
      await event(tx, r, "CANCELLED", final, actor, userId, input.reasonCode, meta);
      await enqueue(tx, notes(r, "cancelled", undefined, ["Request withdrawn", "The guest withdrew the request. The dates are free again."]));
      return;
    }
    const allowed: S[] = by === "GUEST" ? [S.PAYMENT_SUBMITTED, S.CONFIRMED] : [S.CONFIRMED];
    if (!allowed.includes(r.status)) throw conflict("CANNOT_CANCEL", "This reservation cannot be cancelled now.");

    // W6 (A-55, spec §3): paid through CribSpot — no questions; CribSpot refunds the amount due under the policy
    // snapshot (the host who cancels refunds in full) from the money it holds, and the fee is recomputed.
    if (r.collectedViaCribSpot) {
      reason(by, input);
      const refundKes = refundEntitlement(r.cancellationPolicy, r.totalKes, r.checkIn, r.checkInTime, by, now, termsOf(r));
      const kept = r.totalKes - refundKes;
      if (refundKes > 0) {
        await cas(tx, r, allowed, S.CANCELLATION_REFUND_PENDING, { ...base, cancelWasPaid: true, cancelReversalExpected: true, reversalReference: null, refundEntitledKes: refundKes, refundPendingSince: null, refundAutoConfirmAt: null, cancelFinalStatus: final });
        await refundCollectedTx(tx, r, refundKes, "CANCELLATION", userId, `Cancelled by the ${by === "GUEST" ? "guest" : "host"}`);
      } else {
        await cas(tx, r, allowed, final, { ...base, cancelWasPaid: true, cancelReversalExpected: false, refundEntitledKes: 0 });
      }
      await releaseDates(tx, r.id);
      await event(tx, r, "CANCELLED", refundKes > 0 ? S.CANCELLATION_REFUND_PENDING : final, actor, userId, input.reasonCode, { ...meta, refundEntitledKes: refundKes });
      const refundText = refundKes > 0 ? `CribSpot refunds ${kes(refundKes)} to the M-PESA number you paid from; you will be asked to confirm it once it is sent.` : "No refund is due under the cancellation policy.";
      await enqueue(
        tx,
        notes(
          r,
          "cancelled",
          [by === "HOST" ? "Booking cancelled by the host" : "Booking cancelled", refundText],
          [by === "HOST" ? "Booking cancelled" : "Booking cancelled by the guest", `${refundKes > 0 ? `${kes(refundKes)} is refunded to the guest from the payment CribSpot holds. ` : ""}${kept > 0 ? `You keep ${kes(kept)} before CribSpot's fee, released on the usual date.` : "Nothing is paid out for this booking."}`]
        )
      );
      return;
    }
    if (typeof input.wasPaid !== "boolean") throw new DomainError("ANSWER_REQUIRED", 400, "Was it paid? Answer yes or no.");
    const refund = input.wasPaid ? refundEntitlement(r.cancellationPolicy, r.totalKes, r.checkIn, r.checkInTime, by, now, termsOf(r)) : null;
    if (input.wasPaid) {
      if (typeof input.guestExpectsReversal !== "boolean") throw new DomainError("ANSWER_REQUIRED", 400, "Is the guest expecting a reversal? Answer yes or no.");
      if (input.guestExpectsReversal) {
        if (by === "HOST" && !input.reversalReference) throw new DomainError("REVERSAL_REFERENCE_REQUIRED", 400, "Enter the reversal reference of the refund you sent.");
        await cas(tx, r, allowed, S.CANCELLATION_REFUND_PENDING, { ...base, cancelWasPaid: true, cancelReversalExpected: true, reversalReference: input.reversalReference ?? null, refundEntitledKes: refund, refundPendingSince: input.reversalReference ? now : null, refundAutoConfirmAt: input.reversalReference ? refundAutoConfirmAt(now) : null, cancelFinalStatus: final });
        await releaseDates(tx, r.id);
        await event(tx, r, "CANCELLED", S.CANCELLATION_REFUND_PENDING, actor, userId, input.reasonCode, { ...meta, refundEntitledKes: refund });
        await enqueue(tx, notes(r, "cancelled", by === "HOST" ? ["Booking cancelled — did you receive the refund?", `The host cancelled and sent a refund of KES ${(refund ?? 0).toLocaleString("en-KE")} (reference ${input.reversalReference}). Open your trip and answer "Yes, I received it" or "No, it has not arrived".`] : undefined, by === "GUEST" ? ["Booking cancelled by the guest", `Per the policy the guest is entitled to KES ${(refund ?? 0).toLocaleString("en-KE")}. Record the reversal reference when you send it.`] : undefined));
        return;
      }
    }
    reason(by, input);
    await cas(tx, r, allowed, final, { ...base, cancelWasPaid: input.wasPaid, cancelReversalExpected: input.wasPaid ? false : null, refundEntitledKes: refund });
    await releaseDates(tx, r.id);
    await event(tx, r, "CANCELLED", final, actor, userId, input.reasonCode, { ...meta, refundEntitledKes: refund });
    await enqueue(tx, notes(r, "cancelled", by === "HOST" ? ["Booking cancelled by the host", "The host cancelled this booking."] : undefined, by === "GUEST" ? ["Booking cancelled by the guest", "The guest cancelled this booking. The dates are free again."] : undefined));
  });
  return by === "GUEST" ? getGuestReservation(userId, id) : getHostReservation(userId, id);
}

/* ------------------------------- stay and outcome ------------------------------- */

export async function noShow(hostId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    const today = toDate(todayNairobi());
    if (r.status === S.CONFIRMED && (today < r.checkIn || today >= r.checkOut)) throw conflict("NOT_DURING_STAY", "A no-show can be recorded from the check-in date until the check-out date.");
    await cas(tx, r, [S.CONFIRMED], S.NO_SHOW, {});
    await event(tx, r, "NO_SHOW", S.NO_SHOW, ReservationActor.HOST, hostId);
    await enqueue(tx, notes(r, "no-show", ["Marked as a no-show", "The host recorded that you did not arrive. If this is wrong, open a dispute from your trip page."], undefined));
  });
  return getHostReservation(hostId, id);
}

/** "Did the guest pay?" after a pay-on-arrival / pay-at-checkout stay (§17.4). */
export async function paymentOutcome(hostId: string, id: string, paid: boolean) {
  await prisma.$transaction(async (tx) => {
    const r = await forHost(tx, hostId, id);
    if (r.paymentMode === StayPaymentMode.PAY_NOW || r.paymentOutcome) throw conflict("OUTCOME_NOT_NEEDED", "There is no payment question to answer for this reservation.");
    await cas(tx, r, [S.COMPLETED], null, { paymentOutcome: paid ? "PAID" : "NOT_PAID", paymentOutcomeAt: new Date() });
    await event(tx, r, "PAYMENT_OUTCOME", null, ReservationActor.HOST, hostId, null, { paid });
  });
  return getHostReservation(hostId, id);
}

/** Completion (timers job): CONFIRMED → COMPLETED once the checkout date-time has passed. */
export async function complete(id: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const r = await load(tx, id);
    if (r.status !== S.CONFIRMED || nairobiInstant(r.checkOut, r.checkOutTime) > now) return false;
    const outcomeDays = (await getRules()).bnb.timing.paymentOutcomeDays;
    await cas(tx, r, [S.CONFIRMED], S.COMPLETED, { completedAt: now, ...(r.paymentMode === StayPaymentMode.PAY_NOW ? { paymentOutcome: "PAID", paymentOutcomeAt: now } : { paymentOutcomeDueAt: new Date(now.getTime() + outcomeDays * 24 * HOUR) }) });
    await event(tx, r, "COMPLETED", S.COMPLETED, ReservationActor.SYSTEM, null);
    await enqueue(tx, notes(r, "completed", ["Thanks for staying", "Your stay is complete."], r.paymentMode === StayPaymentMode.PAY_NOW ? undefined : ["Did the guest pay?", `Please record whether the guest paid. Without an answer ${outcomeDays ? `in ${formatDays(outcomeDays)}` : "now"}, it is recorded as unconfirmed.`]));
    return true;
  });
}

/* ------------------------------------ expiry ------------------------------------ */

/** REQUESTED past its stored answer deadline, or AWAITING_PAYMENT past its stored payment deadline → EXPIRED, dates freed. */
export async function expire(id: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const r = await load(tx, id);
    const due = (r.status === S.REQUESTED && r.holdExpiresAt && r.holdExpiresAt <= now) || (r.status === S.AWAITING_PAYMENT && r.paymentDueAt && r.paymentDueAt <= now);
    if (!due) return false;
    const from = r.status;
    await cas(tx, r, [from], S.EXPIRED, { holdExpiresAt: null, paymentDueAt: null });
    await releaseDates(tx, r.id);
    await event(tx, r, "EXPIRED", S.EXPIRED, ReservationActor.SYSTEM, null, from === S.REQUESTED ? "HOST_NO_RESPONSE" : "NO_PAYMENT_REFERENCE");
    await enqueue(
      tx,
      from === S.REQUESTED
        ? notes(r, "expired", ["Request expired", "The host did not respond in time. The dates are free again."], ["Request expired", "You did not respond in time, so the request expired."])
        : r.collectedViaCribSpot
          ? notes(r, "expired", ["Reservation expired", "The booking was not paid in time. The dates are free again. If you paid after the deadline, CribSpot refunds it."], ["Reservation expired", "The guest did not pay in time. The dates are free again."])
          : notes(r, "expired", ["Reservation expired", "No payment reference was submitted in time. The dates are free again."], ["Reservation expired", "The guest did not submit a payment reference in time. The dates are free again."])
    );
    return true;
  });
}

/* ------------------------------------ disputes ------------------------------------ */

const DISPUTABLE: S[] = [S.PAYMENT_SUBMITTED, S.CONFIRMED, S.COMPLETED, S.NO_SHOW, S.CANCELLATION_REFUND_PENDING, S.CANCELLED_BY_GUEST, S.CANCELLED_BY_HOST, S.CANCELLED_BY_ADMIN, S.REFUNDED];

async function openDisputeTx(tx: Tx, r: Res, userId: string, by: ReservationActor, statement: string, evidence: string | undefined, from: S[] = DISPUTABLE) {
  await cas(tx, r, from, S.DISPUTED, { disputedFromStatus: r.status });
  const d = await tx.stayDispute.create({ data: { reservationId: r.id, openedById: userId, openedBy: by, statement, evidence: evidence ?? null, previousStatus: r.status } });
  await event(tx, r, "DISPUTE_OPENED", S.DISPUTED, by, userId, null, { disputeId: d.id });
  await enqueue(tx, notes(r, `dispute:${d.id}`, ["Dispute opened", "A CribSpot admin will review it and decide."], ["Dispute opened", "A CribSpot admin will review it and decide."]));
  return d;
}

export async function openDispute(by: "GUEST" | "HOST", userId: string, id: string, statement: string, evidence?: string) {
  await prisma.$transaction(async (tx) => {
    const r = by === "GUEST" ? await forGuest(tx, userId, id) : await forHost(tx, userId, id);
    if (!DISPUTABLE.includes(r.status)) throw conflict("CANNOT_DISPUTE", "A dispute cannot be opened for this reservation now.");
    await openDisputeTx(tx, r, userId, by === "GUEST" ? ReservationActor.GUEST : ReservationActor.HOST, statement, evidence);
  });
  return by === "GUEST" ? getGuestReservation(userId, id) : getHostReservation(userId, id);
}

/**
 * CF-1 (A-53): an admin cancellation (direct, or deciding a dispute) where the guest had paid. The booking
 * goes to CANCELLATION_REFUND_PENDING (final status CANCELLED_BY_ADMIN): with a reversal reference the guest
 * is asked at once to confirm it; without one the host is asked to send the refund and record its reference.
 * CribSpot never moves the money (A-6).
 */
export async function adminRefundTx(tx: Tx, r: Res, from: S[], adminId: string, why: string, refund: { amountKes: number; reversalReference?: string }, extra: Prisma.ReservationUncheckedUpdateInput = {}) {
  const now = new Date();
  // W6 (A-55): a booking paid through CribSpot is refunded by CribSpot from the money it holds (or, after release,
  // from the host's earnings — a shortfall becomes host debt). The admin sends it from the refund queue.
  const collected = r.collectedViaCribSpot && (r.status !== S.AWAITING_PAYMENT && r.status !== S.REQUESTED);
  if (r.collectedViaCribSpot && !collected) throw new DomainError("NOT_PAID", 409, "Nothing has been paid for this booking, so there is nothing to refund. Cancel it without a refund.");
  const reference = collected ? null : (refund.reversalReference ?? null);
  await cas(tx, r, from, S.CANCELLATION_REFUND_PENDING, {
    ...extra,
    cancelledAt: now,
    cancelledBy: ReservationActor.ADMIN,
    cancelReasonText: why,
    cancelWasPaid: true,
    cancelReversalExpected: true,
    reversalReference: reference,
    refundEntitledKes: refund.amountKes,
    refundPendingSince: reference ? now : null,
    refundAutoConfirmAt: reference ? refundAutoConfirmAt(now) : null,
    refundConfirmedAt: null,
    refundAutoConfirmed: false,
    cancelFinalStatus: S.CANCELLED_BY_ADMIN,
    holdExpiresAt: null,
    paymentDueAt: null,
    hostConfirmDueAt: null,
  });
  await releaseDates(tx, r.id);
  await event(tx, r, "CANCELLED", S.CANCELLATION_REFUND_PENDING, ReservationActor.ADMIN, adminId, why, { refundEntitledKes: refund.amountKes });
  const amount = refund.amountKes.toLocaleString("en-KE");
  if (collected) {
    await refundCollectedTx(tx, r, refund.amountKes, (extra as { cancelReasonCode?: string }).cancelReasonCode === "DISPUTE" ? "DISPUTE" : "CANCELLATION", adminId, why);
    await enqueue(tx, notes(r, `admin-refund:${now.getTime()}`, ["Booking cancelled by CribSpot — refund due", `CribSpot refunds KES ${amount} to the M-PESA number you paid from. You will be asked to confirm it once it is sent. ${why}`], ["Booking cancelled by CribSpot", `KES ${amount} is refunded to the guest from this booking's payment. ${why}`]));
    return;
  }
  await enqueue(
    tx,
    notes(
      r,
      `admin-refund:${now.getTime()}`,
      reference
        ? ["Booking cancelled by CribSpot — did you receive the refund?", `A refund of KES ${amount} was sent (reference ${reference}). Open your trip and answer "Yes, I received it" or "No, it has not arrived". ${why}`]
        : ["Booking cancelled by CribSpot — refund due", `A refund of KES ${amount} is due to you from the host. You will be asked to confirm it once its reference is recorded. ${why}`],
      reference ? ["Booking cancelled by CribSpot", `A refund of KES ${amount} was recorded (reference ${reference}). ${why}`] : ["Booking cancelled by CribSpot — send the refund", `Send the guest KES ${amount}, then record the reference on the booking. ${why}`]
    )
  );
}

export { load as loadReservation, cas, releaseDates, event as recordEvent, notes as reservationNotes };
