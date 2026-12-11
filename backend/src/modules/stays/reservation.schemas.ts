// backend/src/modules/stays/reservation.schemas.ts — reservation contracts (A-49 §17.4–§17.8) + OpenAPI.
import { registry, z } from "../../lib/openapi/registry";
import { bearer, errBody, okJson } from "./stay.schemas";
import { GUEST_REASONS, HOST_REASONS } from "./reservation.service";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const ref = (what: string) => z.string().trim().regex(/^[A-Za-z0-9-]{6,40}$/, `Enter the ${what} (6–40 letters or digits).`);

export const RequestBodySchema = registry.register(
  "ReservationRequest",
  z.strictObject({
    listingId: z.string().min(1).max(64),
    checkIn: date.openapi({ example: "2027-03-10" }),
    checkOut: date.openapi({ example: "2027-03-13", description: "Exclusive: the check-out day can be booked by someone else." }),
    guests: z.number().int().min(1).max(50),
    message: z.string().trim().max(2000).optional().openapi({ description: "Opens the reservation conversation with the host." }),
  })
);
export const IdempotencyHeaderSchema = z.object({ "idempotency-key": z.string().regex(/^[A-Za-z0-9_-]{16,128}$/).openapi({ description: "Required. A new random key per booking attempt; repeating it returns the original reservation." }) });
export const AcceptBodySchema = registry.register("ReservationAcceptRequest", z.strictObject({ paymentMode: z.enum(["PAY_NOW", "PAY_ON_ARRIVAL", "PAY_AT_CHECKOUT"]) }));
export const DeclineBodySchema = registry.register("ReservationDeclineRequest", z.strictObject({ reason: z.string().trim().max(500).optional() }));
export const PaymentSubmittedBodySchema = registry.register("PaymentSubmittedRequest", z.strictObject({ reference: ref("payment reference (e.g. the M-PESA code)") }));
export const ReversalBodySchema = registry.register("ReversalRequest", z.strictObject({ reversalReference: ref("reversal reference") }));
export const RefundConfirmationBodySchema = registry.register("RefundConfirmationRequest", z.strictObject({ received: z.boolean(), statement: z.string().trim().max(5000).optional().openapi({ description: "Required when `received` is false (opens a dispute)." }) }));
export const CancelBodySchema = registry.register(
  "ReservationCancelRequest",
  z
    .strictObject({
      wasPaid: z.boolean().optional().openapi({ description: "\"Was it paid?\" — required once a payment may have been made." }),
      guestExpectsReversal: z.boolean().optional().openapi({ description: "\"Is the guest expecting a reversal?\" — required when paid." }),
      reversalReference: ref("reversal reference").optional().openapi({ description: "Required from the host when a reversal is expected." }),
      reasonCode: z.enum([...new Set([...GUEST_REASONS, ...HOST_REASONS])] as [string, ...string[]]).optional(),
      reasonText: z.string().trim().max(1000).optional().openapi({ description: "Required with OTHER." }),
    })
    .openapi({ description: `Guest reasons: ${GUEST_REASONS.join(", ")}. Host reasons: ${HOST_REASONS.join(", ")}.` })
);
export const PaymentOutcomeBodySchema = registry.register("PaymentOutcomeRequest", z.strictObject({ paid: z.boolean() }));
export const DisputeBodySchema = registry.register("DisputeRequest", z.strictObject({ statement: z.string().trim().min(10).max(5000), evidence: z.string().trim().max(5000).optional() }));
export const HostListQuerySchema = z.strictObject({ status: z.enum(["REQUESTED", "AWAITING_PAYMENT", "PAYMENT_SUBMITTED", "CONFIRMED", "COMPLETED", "DECLINED", "EXPIRED", "CANCELLATION_REFUND_PENDING", "REFUNDED", "CANCELLED_BY_GUEST", "CANCELLED_BY_HOST", "CANCELLED_BY_ADMIN", "NO_SHOW", "DISPUTED"]).optional() });
export const AdminRefundSchema = z
  .strictObject({
    amountKes: z.number().int().min(0).max(100_000_000).openapi({ description: "What the guest is owed. At least KES 1, except for a booking paid through CribSpot (W6), where the admin must choose 0 to the amount paid explicitly (A-59)." }),
    reversalReference: ref("reversal reference").optional().openapi({ description: "When the refund was already sent; otherwise the host is asked to send it and record the reference." }),
  })
  .openapi({ description: "CF-1: the guest had paid. The booking goes to CANCELLATION_REFUND_PENDING and ends REFUNDED once the guest confirms (or after the refund auto-confirm delay, a platform setting)." });

export const StkPayBodySchema = registry.register("StayPayRequest", z.strictObject({ phone: z.string().trim().min(9).max(16).openapi({ example: "0712345678", description: "M-PESA number (07…, 01…, 2547…, 2541…)." }) }));
export const StayPaymentSchema = registry.register(
  "StayPayment",
  z.object({
    id: z.string(),
    status: z.enum(["PENDING", "SUCCESS", "FAILED", "EXPIRED"]),
    amountKes: z.number().int(),
    phone: z.string().openapi({ description: "Masked." }),
    receipt: z.string().nullable(),
    failureReason: z.string().nullable(),
    disposition: z.string().nullable().openapi({ description: "BOOKING (confirmed it) or SUSPENSE (late, duplicate, wrong amount: refunded by CribSpot)." }),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
  })
);

export const ReservationSchema = registry.register(
  "Reservation",
  z.looseObject({
    id: z.string(),
    code: z.string().openapi({ example: "CS-7K3Q9P" }),
    status: z.string(),
    paymentMode: z.string().nullable(),
    listing: z.looseObject({ id: z.string(), title: z.string(), coverPhotoUrl: z.string().nullable().openapi({ description: "W7f: the stay's cover photo (`/uploads/...`), or null when it has none." }) }),
    checkIn: z.string(),
    checkOut: z.string(),
    nights: z.number().int(),
    guests: z.number().int(),
    price: z.looseObject({ totalKes: z.number().int() }),
    policyTerms: z.object({ fullRefundHours: z.number().int(), laterRefundPercent: z.number().int() }).openapi({ description: "W5b: the cancellation-policy thresholds this booking was given (snapshot at request)." }),
    deadlines: z.looseObject({}),
    cancellation: z.looseObject({}).nullable(),
    privateDetails: z.looseObject({}).nullable().openapi({ description: "Exact pin, address and check-in details: for the guest only from CONFIRMED; always for host and admins." }),
    payNow: z
      .object({ collectedViaCribSpot: z.boolean(), totalKes: z.number().int(), feeKes: z.number().int().nullable(), hostNetKes: z.number().int().nullable(), releaseAt: z.string().nullable(), releasedAt: z.string().nullable(), latestPayment: StayPaymentSchema.nullable(), paid: z.boolean() })
      .nullable()
      .openapi({ description: "W6: pay now through CribSpot. Fee, host net and release time for the host and admins only." }),
  })
);

/* ---------------------------------- paths ---------------------------------- */

const P = z.object({ id: z.string() });
const body = (schema: z.ZodType) => ({ body: { required: true, content: { "application/json": { schema } } } });
const common = { 401: errBody("Not signed in."), 404: errBody("Not found, not yours, or BnB is off."), 409: errBody("The reservation is not in a state that allows this (`STATE_CHANGED`, …).") };
const g = (method: "get" | "post", path: string, summary: string, description: string, extra: object) => registry.registerPath({ method, path, tags: ["BnB: reservations"], summary, description, security: bearer, ...extra } as never);
const hp = (method: "get" | "post", path: string, summary: string, description: string, extra: object) => registry.registerPath({ method, path, tags: ["BnB: host reservations"], summary, description, security: bearer, ...extra } as never);

g("post", "/api/reservations", "Request a stay (holds the dates)", "Needs a confirmed email and a phone on the profile (403 `PROFILE_INCOMPLETE`); at most `bnb.timing.maxPendingRequests` pending requests (a platform setting, GET /api/settings/public; 409 `TOO_MANY_PENDING_REQUESTS`); the host must be taking bookings (409 `HOST_NOT_TAKING_BOOKINGS`); 409 `DATES_UNAVAILABLE` on overlap. The host has 6 hours to answer. Price computed on the server and snapshotted.", {
  request: { headers: IdempotencyHeaderSchema, ...body(RequestBodySchema) },
  responses: { 201: okJson(ReservationSchema, "Requested."), 200: okJson(ReservationSchema, "Replay of the same Idempotency-Key."), 400: errBody("Invalid request or stay rules."), 403: errBody("Profile incomplete."), ...common },
});
g("post", "/api/reservations/{id}/pay", "Pay with M-PESA (pay now through CribSpot)", "W6 (A-55): sends an STK prompt for the booking total to the phone given (account reference = booking code). Needs an `Idempotency-Key` header (a replay returns the same attempt, 200). One prompt in flight per booking (409 `PAYMENT_IN_PROGRESS`); retry after a failure; rate-limited per booking and per guest (429). The booking confirms itself once M-PESA's result is verified (STK Query, exact amount, unique receipt); poll the reservation for `payNow.latestPayment`. 409 `PAYMENT_WINDOW_CLOSED` after the deadline (`bnb.timing.paymentHours`), `NOT_PAYABLE` otherwise; 502 `MPESA_UNAVAILABLE` if the prompt could not be sent.", {
  request: { params: P, headers: IdempotencyHeaderSchema, ...body(StkPayBodySchema) },
  responses: { 201: okJson(StayPaymentSchema, "Prompt sent."), 200: okJson(StayPaymentSchema, "Replay of the same Idempotency-Key."), 400: errBody("Invalid phone or missing key."), 429: errBody("Too many attempts."), 502: errBody("M-PESA unavailable."), ...common },
});
g("get", "/api/reservations/mine", "My trips", "Newest first.", { responses: { 200: okJson(z.array(ReservationSchema), "Reservations."), 401: common[401] } });
g("get", "/api/reservations/{id}", "One of my trips", "", { request: { params: P }, responses: { 200: okJson(ReservationSchema, "Reservation."), ...common } });
g("post", "/api/reservations/{id}/payment-submitted", "I have paid — submit the payment reference", "From AWAITING_PAYMENT, before the reservation's `paymentBy` deadline. The host then has `bnb.timing.hostConfirmHours` (a platform setting) to confirm receipt.", { request: { params: P, ...body(PaymentSubmittedBodySchema) }, responses: { 200: okJson(ReservationSchema, "Submitted."), 400: errBody("Invalid reference."), ...common } });
g("post", "/api/reservations/{id}/cancel", "Cancel my request or booking", "Before payment: withdraws at once. After a payment may have been made: answer `wasPaid` and `guestExpectsReversal`; the refund entitlement is computed from the policy snapshot and recorded (CribSpot never moves money).", { request: { params: P, ...body(CancelBodySchema) }, responses: { 200: okJson(ReservationSchema, "Cancelled."), 400: errBody("Missing answers or reason."), ...common } });
g("get", "/api/reservations/{id}/cancellation-quote", "What I would be refunded if I cancelled now", "Read-only. `refundIfPaidKes` is the refund due under the booking's cancellation policy snapshot if the guest has paid (§17.7); the host pays it, never CribSpot. 409 when the booking can no longer be cancelled.", {
  request: { params: P },
  responses: { 200: okJson(z.object({ policy: z.enum(["FLEXIBLE", "MODERATE", "FIRM"]), totalKes: z.number().int(), refundIfPaidKes: z.number().int() }), "Quote."), ...common },
});
g("post", "/api/reservations/{id}/refund-confirmation", "Confirm (or deny) receiving a refund", "A-53: `received: true` moves CANCELLATION_REFUND_PENDING → REFUNDED (who cancelled stays in `cancellation.by`) and tells the host; `received: false` opens a dispute (statement required). Only once the reversal reference is recorded (409 REFUND_NOT_SENT before). Auto-confirmed (→ REFUNDED) 7 days after the reference is recorded.", { request: { params: P, ...body(RefundConfirmationBodySchema) }, responses: { 200: okJson(ReservationSchema, "Recorded."), 400: errBody("Statement missing."), ...common } });
g("post", "/api/reservations/{id}/disputes", "Open a dispute", "Written statement (and optional evidence text); an admin decides. No deadline.", { request: { params: P, ...body(DisputeBodySchema) }, responses: { 200: okJson(ReservationSchema, "Disputed."), 400: errBody("Statement too short."), ...common } });

hp("get", "/api/host/reservations", "Reservations of my stays", "Newest first; optional `status` filter.", { request: { query: HostListQuerySchema }, responses: { 200: okJson(z.array(ReservationSchema), "Reservations."), 401: common[401] } });
hp("get", "/api/host/reservations/{id}", "One reservation of my stays", "", { request: { params: P }, responses: { 200: okJson(ReservationSchema, "Reservation."), ...common } });
hp("get", "/api/host/reservations/{id}/pay-now-quote", "Pay now: guest total, CribSpot fee and my net", "W6: what accepting with Pay now would give, under the fee schedule and release delay in force now (fixed at acceptance).", {
  request: { params: P },
  responses: { 200: okJson(z.object({ totalKes: z.number().int(), feeKes: z.number().int(), hostNetKes: z.number().int(), feeDescription: z.string(), releaseAt: z.string(), paymentHours: z.number().int() }), "Quote."), ...common },
});
hp("get", "/api/host/status", "Am I taking bookings?", "`takingBookings` is false while any payment confirmation is overdue (§17.5); lists the overdue ones and any suspension.", {
  responses: { 200: okJson(z.object({ takingBookings: z.boolean(), overdue: z.array(z.object({ id: z.string(), code: z.string(), hostConfirmDueAt: z.string().nullable(), totalKes: z.number().int() })), suspended: z.boolean(), suspendedUntil: z.string().nullable(), reviewFlagged: z.boolean() }), "Status."), 401: common[401] },
});
for (const [action, schema, summary, description] of [
  ["accept", AcceptBodySchema, "Accept a request", "W6 (A-55): PAY_NOW → AWAITING_PAYMENT, collected by CribSpot (the guest pays by M-PESA prompt within `bnb.timing.paymentHours`); the processing fee (schedule in force), the host's net and the release date (check-in + `payments.releaseDelayDays`) are snapshotted now. A KES 0 total is confirmed at once. PAY_ON_ARRIVAL / PAY_AT_CHECKOUT → CONFIRMED; the host's payment methods are snapshotted for the guest."],
  ["decline", DeclineBodySchema, "Decline a request", "The dates are freed."],
  ["confirm-payment", null, "Confirm the payment was received", "PAYMENT_SUBMITTED → CONFIRMED."],
  ["decline-payment", ReversalBodySchema, "Decline after payment (with the reversal reference)", "PAYMENT_SUBMITTED → CANCELLATION_REFUND_PENDING; dates freed; the guest confirms receipt (auto after `bnb.timing.refundAutoConfirmDays`)."],
  ["record-reversal", ReversalBodySchema, "Record the refund reversal reference", "For a cancellation awaiting the host's refund (guest or admin cancellation). The guest is then asked to confirm receipt."],
  ["cancel", CancelBodySchema, "Cancel a confirmed booking", "Answer `wasPaid`; if paid, `guestExpectsReversal`; if a reversal is expected, `reversalReference`; otherwise a reason. Counted towards the host-cancellation review (§17.7)."],
  ["no-show", null, "Record a no-show", "From the check-in date until the check-out date."],
  ["payment-outcome", PaymentOutcomeBodySchema, "Did the guest pay? (pay on arrival / at checkout)", "After completion. Without an answer within `bnb.timing.paymentOutcomeDays` (snapshotted at completion): PAYMENT_UNCONFIRMED_BY_HOST."],
  ["disputes", DisputeBodySchema, "Open a dispute", "Written statement; an admin decides."],
] as const) {
  hp("post", `/api/host/reservations/{id}/${action}`, summary, description, { request: { params: P, ...(schema ? body(schema) : {}) }, responses: { 200: okJson(ReservationSchema, "Done."), 400: errBody("Invalid input."), 403: errBody("Suspended host (accept)."), ...common } });
}
