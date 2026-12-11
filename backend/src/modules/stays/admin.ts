// backend/src/modules/stays/admin.ts — BnB administration (A-49 §17.7, §17.8): stays moderation, host suspension,
// reservations search and cancellation, the disputes queue, the suspended-host and host-review queues, and the
// BnB settings. Every change is audited. Mounted under /api/admin (behind the BnB flag).
import { Router, type Request } from "express";
import { AllowanceKind, AllowanceReleaseReason, Prisma, ReservationActor, ReservationStatus as S, StayStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { auditLog } from "../../utils/audit";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { DomainError } from "../../lib/http/errors";
import { registry, z } from "../../lib/openapi/registry";
import { releaseStay } from "../allowances/allowance.service";
import { BNB_DEFAULTS, bnbConfig } from "./bnbFlag";
import { isSuspended } from "./hostStatus";
import { h, parse, uid } from "./http";
import { enqueue } from "./outbox";
import { LISTING_WITH_COVER, adminRefundTx, cas, loadReservation, recordEvent, releaseDates, reservationNotes, reservationView } from "./reservation.service";
import { AdminRefundSchema } from "./reservation.schemas";
import { bearer, errBody, okJson } from "./stay.schemas";

/* --------------------------------- schemas --------------------------------- */

const reason = z.string().trim().min(3).max(1000);
export const StaysQuerySchema = z.strictObject({ status: z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED", "SUSPENDED", "ARCHIVED"]).optional(), q: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() });
export const ReasonBodySchema = registry.register("AdminReasonRequest", z.strictObject({ reason }));
export const HostSuspendBodySchema = registry.register("HostSuspendRequest", z.strictObject({ reason, until: z.iso.datetime().optional().openapi({ description: "Temporary suspension until this instant; omit for permanent." }) }));
export const AdminCancelBodySchema = registry.register("AdminReservationCancelRequest", z.strictObject({ reason, refund: AdminRefundSchema.optional() }));
export const ReservationsQuerySchema = z.strictObject({ code: z.string().trim().max(20).optional(), status: z.nativeEnum(S).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() });
export const DisputesQuerySchema = z.strictObject({ status: z.enum(["OPEN", "RESOLVED"]).optional() });
export const DecideBodySchema = registry.register(
  "DisputeDecisionRequest",
  z.strictObject({
    outcome: z.enum(["RESTORE", "COMPLETED", "CANCELLED_BY_ADMIN"]).openapi({ description: "RESTORE returns the reservation to its status before the dispute." }),
    note: reason,
    suspendHost: z.strictObject({ reason, until: z.iso.datetime().optional() }).optional(),
    refund: AdminRefundSchema.optional().openapi({ description: "Only with CANCELLED_BY_ADMIN, when the guest had paid." }),
  })
);
export const BnbSettingsSchema = registry.register("BnbSettings", z.strictObject({ enabled: z.boolean(), hostCancellationReview: z.strictObject({ count: z.number().int().min(1).max(100), days: z.number().int().min(1).max(3650) }) }));

/* --------------------------------- service --------------------------------- */

const TERMINAL: S[] = [S.COMPLETED, S.DECLINED, S.EXPIRED, S.CANCELLED_BY_GUEST, S.CANCELLED_BY_HOST, S.CANCELLED_BY_ADMIN, S.REFUNDED];
const audit = (req: Request, action: string, targetType: string, targetId: string, metadata: object = {}) => auditLog(req, { action, targetType, targetId, metadata });

async function listStays(q: z.infer<typeof StaysQuerySchema>) {
  const where: Prisma.StayListingWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" } }, { slug: { contains: q.q, mode: "insensitive" } }, { host: { email: { contains: q.q, mode: "insensitive" } } }] } : {}) };
  const page = q.page ?? 1;
  const [items, total] = await Promise.all([
    prisma.stayListing.findMany({ where, orderBy: { createdAt: "desc" }, take: 50, skip: (page - 1) * 50, select: { id: true, slug: true, title: true, status: true, featured: true, county: true, area: true, nightlyPriceKes: true, suspendedReason: true, createdAt: true, host: { select: { id: true, name: true, email: true, hostSuspendedAt: true, hostSuspendedUntil: true } } } }),
    prisma.stayListing.count({ where }),
  ]);
  return { page, total, items: items.map((s) => ({ ...s, host: { id: s.host.id, name: s.host.name, email: s.host.email, suspended: isSuspended(s.host) } })) };
}

async function suspendStay(req: Request, id: string, why: string) {
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "StayListing" WHERE "id" = ${id} FOR UPDATE`;
    const s = await tx.stayListing.findUnique({ where: { id } });
    if (!s || s.status === StayStatus.ARCHIVED) throw new DomainError("NOT_FOUND", 404, "Stay not found.");
    if (s.status === StayStatus.SUSPENDED) throw new DomainError("ALREADY_SUSPENDED", 409, "This stay is already suspended.");
    await releaseStay(tx, id, [AllowanceKind.STAY_LISTING, AllowanceKind.STAY_FEATURED], AllowanceReleaseReason.ADMIN);
    const confirmed = await tx.reservation.count({ where: { listingId: id, status: S.CONFIRMED } });
    await enqueue(tx, [{ key: `stay:${id}:suspended:${Date.now()}`, userId: s.hostId, title: "Stay suspended", body: `CribSpot suspended "${s.title}". Reason: ${why}`, link: `/host/stays/${id}` }]);
    return tx.stayListing.update({ where: { id }, data: { status: StayStatus.SUSPENDED, suspendedAt: new Date(), suspendedReason: why, featured: false }, select: { id: true, status: true, suspendedReason: true } }).then((r) => ({ ...r, confirmedBookingsKept: confirmed }));
  });
  await audit(req, "STAY_SUSPENDED", "STAY", id, { reason: why });
  return out;
}

async function unsuspendStay(req: Request, id: string) {
  const { count } = await prisma.stayListing.updateMany({ where: { id, status: StayStatus.SUSPENDED }, data: { status: StayStatus.UNPUBLISHED, suspendedAt: null, suspendedReason: null } });
  if (!count) throw new DomainError("NOT_SUSPENDED", 409, "This stay is not suspended.");
  await audit(req, "STAY_UNSUSPENDED", "STAY", id);
  return { id, status: "UNPUBLISHED" as const };
}

async function suspendHost(req: Request, hostId: string, why: string, until?: string) {
  const u = await prisma.user.findUnique({ where: { id: hostId }, select: { id: true } });
  if (!u) throw new DomainError("NOT_FOUND", 404, "User not found.");
  const untilDate = until ? new Date(until) : null;
  if (untilDate && untilDate <= new Date()) throw new DomainError("VALIDATION_ERROR", 400, "The end of a temporary suspension must be in the future.");
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: hostId }, data: { hostSuspendedAt: new Date(), hostSuspendedUntil: untilDate, hostSuspensionReason: why } });
    await enqueue(tx, [{ key: `host:${hostId}:suspended:${Date.now()}`, userId: hostId, title: "Hosting suspended", body: `Your hosting on CribSpot is suspended${untilDate ? ` until ${untilDate.toISOString().slice(0, 10)}` : ""}. New requests are refused; existing confirmed bookings stay. Reason: ${why}`, link: "/host" }]);
  });
  await audit(req, "HOST_SUSPENDED", "USER", hostId, { reason: why, until: untilDate?.toISOString() ?? null });
  return { hostId, suspended: true, until: untilDate?.toISOString() ?? null };
}

async function unsuspendHost(req: Request, hostId: string) {
  const { count } = await prisma.user.updateMany({ where: { id: hostId, hostSuspendedAt: { not: null } }, data: { hostSuspendedAt: null, hostSuspendedUntil: null, hostSuspensionReason: null } });
  if (!count) throw new DomainError("NOT_SUSPENDED", 409, "This host is not suspended.");
  await audit(req, "HOST_UNSUSPENDED", "USER", hostId);
  return { hostId, suspended: false };
}

async function clearReview(req: Request, hostId: string) {
  const { count } = await prisma.user.updateMany({ where: { id: hostId, hostReviewFlaggedAt: { not: null } }, data: { hostReviewFlaggedAt: null } });
  if (!count) throw new DomainError("NOT_FLAGGED", 409, "This host is not in the review queue.");
  await audit(req, "HOST_REVIEW_CLEARED", "USER", hostId);
  return { hostId, reviewFlagged: false };
}

async function listReservations(q: z.infer<typeof ReservationsQuerySchema>) {
  const where: Prisma.ReservationWhereInput = { ...(q.code ? { code: q.code.toUpperCase() } : {}), ...(q.status ? { status: q.status } : {}) };
  const page = q.page ?? 1;
  const [rows, total] = await Promise.all([prisma.reservation.findMany({ where, include: { listing: LISTING_WITH_COVER, stayPayments: { orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { createdAt: "desc" }, take: 50, skip: (page - 1) * 50 }), prisma.reservation.count({ where })]);
  return { page, total, items: rows.map((r) => reservationView(r, "ADMIN")) };
}

async function getReservation(id: string) {
  const r = await loadReservation(prisma, id);
  const [events, disputes] = await Promise.all([
    prisma.reservationEvent.findMany({ where: { reservationId: id }, orderBy: { createdAt: "asc" } }),
    prisma.stayDispute.findMany({ where: { reservationId: id }, orderBy: { createdAt: "asc" } }),
  ]);
  return { ...reservationView(r, "ADMIN"), events, disputes };
}

/** W6: the guest paid this booking through CribSpot (a verified payment confirmed it). */
async function paidThroughCribSpot(tx: Prisma.TransactionClient, r: { id: string; collectedViaCribSpot: boolean }) {
  return r.collectedViaCribSpot && (await tx.stayPayment.count({ where: { reservationId: r.id, status: "SUCCESS", disposition: "BOOKING" } })) > 0;
}

/**
 * H-037 (A-59): for a booking paid through CribSpot the admin must choose the guest refund explicitly (0 to the
 * amount paid); nothing defaults silently to the host. For other bookings a refund, when given, is at least KES 1.
 */
function checkRefundChoice(paid: boolean, totalKes: number, refund?: { amountKes: number }) {
  if (paid && !refund) throw new DomainError("REFUND_AMOUNT_REQUIRED", 400, `The guest paid ${totalKes.toLocaleString("en-KE")} KES through CribSpot. Choose how much CribSpot refunds (0 to the full amount).`);
  if (!paid && refund && refund.amountKes < 1) throw new DomainError("VALIDATION_ERROR", 400, "A refund is at least KES 1.");
  if (paid && refund && refund.amountKes > totalKes) throw new DomainError("REFUND_TOO_LARGE", 400, `The refund cannot be more than the ${totalKes.toLocaleString("en-KE")} KES paid.`);
}
const splitOf = (paid: boolean, totalKes: number, refund?: { amountKes: number }) => (paid ? { paidThroughCribSpot: true, paidKes: totalKes, refundKes: refund?.amountKes ?? 0, hostKeepsBeforeFeeKes: totalKes - (refund?.amountKes ?? 0) } : { paidThroughCribSpot: false, refundKes: refund?.amountKes ?? null });

async function adminCancel(req: Request, id: string, why: string, refund?: z.infer<typeof AdminRefundSchema>) {
  const adminId = uid(req);
  const split = await prisma.$transaction(async (tx) => {
    const r = await loadReservation(tx, id);
    if (TERMINAL.includes(r.status)) throw new DomainError("CANNOT_CANCEL", 409, "This reservation is already finished.");
    const paid = await paidThroughCribSpot(tx, r);
    checkRefundChoice(paid, r.totalKes, refund);
    if (refund && refund.amountKes > 0) {
      await adminRefundTx(tx, r, [r.status], adminId, why, refund, { cancelReasonCode: "ADMIN" });
      await tx.stayDispute.updateMany({ where: { reservationId: id, status: "OPEN" }, data: { status: "RESOLVED", outcome: S.CANCELLED_BY_ADMIN, decisionNote: why, decidedById: adminId, decidedAt: new Date() } });
      return splitOf(paid, r.totalKes, refund);
    }
    await cas(tx, r, [r.status], S.CANCELLED_BY_ADMIN, { cancelledAt: new Date(), cancelledBy: ReservationActor.ADMIN, cancelReasonCode: "ADMIN", cancelReasonText: why, holdExpiresAt: null, paymentDueAt: null, hostConfirmDueAt: null, ...(paid ? { cancelWasPaid: true, cancelReversalExpected: false, refundEntitledKes: 0 } : {}) });
    await releaseDates(tx, r.id);
    await recordEvent(tx, r, "CANCELLED", S.CANCELLED_BY_ADMIN, ReservationActor.ADMIN, adminId, why, paid ? { refundEntitledKes: 0 } : {});
    await tx.stayDispute.updateMany({ where: { reservationId: id, status: "OPEN" }, data: { status: "RESOLVED", outcome: S.CANCELLED_BY_ADMIN, decisionNote: why, decidedById: adminId, decidedAt: new Date() } });
    await enqueue(tx, reservationNotes(r, "admin-cancelled", ["Booking cancelled by CribSpot", paid ? `No refund is due. ${why}` : why], ["Booking cancelled by CribSpot", paid ? `You keep the payment, less CribSpot's fee, released on the usual date. ${why}` : why]));
    return splitOf(paid, r.totalKes, refund);
  });
  await audit(req, "RESERVATION_CANCELLED_BY_ADMIN", "RESERVATION", id, { reason: why, ...split });
  return getReservation(id);
}

async function listDisputes(status?: "OPEN" | "RESOLVED") {
  const rows = await prisma.stayDispute.findMany({ where: status ? { status } : {}, orderBy: { createdAt: "asc" }, take: 200, include: { reservation: { select: { id: true, code: true, status: true, guestId: true, hostId: true, totalKes: true, collectedViaCribSpot: true, listing: { select: { title: true } } } } } });
  return rows;
}

async function decide(req: Request, disputeId: string, body: z.infer<typeof DecideBodySchema>) {
  const adminId = uid(req);
  const d = await prisma.stayDispute.findUnique({ where: { id: disputeId } });
  if (!d) throw new DomainError("NOT_FOUND", 404, "Dispute not found.");
  if (d.status !== "OPEN") throw new DomainError("ALREADY_DECIDED", 409, "This dispute has already been decided.");
  if (body.refund && body.outcome !== "CANCELLED_BY_ADMIN") throw new DomainError("VALIDATION_ERROR", 400, "A refund can only be recorded when CribSpot cancels the booking.");
  const split = await prisma.$transaction(async (tx) => {
    const r = await loadReservation(tx, d.reservationId);
    const paid = await paidThroughCribSpot(tx, r);
    if (body.outcome === "CANCELLED_BY_ADMIN") checkRefundChoice(paid, r.totalKes, body.refund);
    const to = body.outcome === "RESTORE" ? d.previousStatus : body.outcome === "COMPLETED" ? S.COMPLETED : S.CANCELLED_BY_ADMIN;
    const claimed = await tx.stayDispute.updateMany({ where: { id: d.id, status: "OPEN" }, data: { status: "RESOLVED", outcome: to, decisionNote: body.note, decidedById: adminId, decidedAt: new Date() } });
    if (claimed.count !== 1) throw new DomainError("ALREADY_DECIDED", 409, "This dispute has already been decided.");
    if (body.refund && body.refund.amountKes > 0) {
      await adminRefundTx(tx, r, [S.DISPUTED], adminId, body.note, body.refund, { disputedFromStatus: null, cancelReasonCode: "DISPUTE" });
      await recordEvent(tx, r, "DISPUTE_DECIDED", S.CANCELLATION_REFUND_PENDING, ReservationActor.ADMIN, adminId, body.note, { disputeId: d.id, outcome: body.outcome, refundKes: body.refund.amountKes });
      return splitOf(paid, r.totalKes, body.refund);
    }
    await cas(tx, r, [S.DISPUTED], to, { disputedFromStatus: null, ...(to === S.CANCELLED_BY_ADMIN ? { cancelledAt: new Date(), cancelledBy: ReservationActor.ADMIN, cancelReasonCode: "DISPUTE", cancelReasonText: body.note } : {}), ...(to === S.COMPLETED && !r.completedAt ? { completedAt: new Date() } : {}) });
    if (to === S.CANCELLED_BY_ADMIN) await releaseDates(tx, r.id);
    await recordEvent(tx, r, "DISPUTE_DECIDED", to, ReservationActor.ADMIN, adminId, body.note, { disputeId: d.id, outcome: body.outcome });
    await enqueue(tx, reservationNotes(r, `dispute:${d.id}:decided`, ["Dispute decided", body.note], ["Dispute decided", body.note]));
    return to === S.CANCELLED_BY_ADMIN ? splitOf(paid, r.totalKes, body.refund) : {};
  });
  if (body.suspendHost) {
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: d.reservationId }, select: { hostId: true } });
    await suspendHost(req, r.hostId, body.suspendHost.reason, body.suspendHost.until);
  }
  await audit(req, "STAY_DISPUTE_DECIDED", "STAY_DISPUTE", d.id, { outcome: body.outcome, refundKes: body.refund?.amountKes ?? null, ...split });
  return prisma.stayDispute.findUniqueOrThrow({ where: { id: d.id } });
}

/** Admin queues: confirmed bookings of suspended hosts or listings (§17.8), and hosts flagged by cancellations (§17.7). */
async function queues() {
  const now = new Date();
  const suspendedHosts = await prisma.user.findMany({ where: { hostSuspendedAt: { not: null }, OR: [{ hostSuspendedUntil: null }, { hostSuspendedUntil: { gt: now } }] }, select: { id: true } });
  const confirmed = await prisma.reservation.findMany({
    where: { status: S.CONFIRMED, OR: [{ hostId: { in: suspendedHosts.map((s) => s.id) } }, { listing: { status: StayStatus.SUSPENDED } }] },
    include: { listing: LISTING_WITH_COVER },
    orderBy: { checkIn: "asc" },
    take: 200,
  });
  const review = await prisma.user.findMany({ where: { hostReviewFlaggedAt: { not: null } }, select: { id: true, name: true, email: true, hostReviewFlaggedAt: true }, orderBy: { hostReviewFlaggedAt: "asc" } });
  return { suspendedHostBookings: confirmed.map((r) => reservationView(r, "ADMIN")), hostReview: review };
}

async function saveSettings(req: Request, s: z.infer<typeof BnbSettingsSchema>) {
  const row = await prisma.systemSetting.findFirst();
  const current = (row?.config ?? {}) as Record<string, unknown>;
  // W5b: merge, so bnb.timing and bnb.policies (Rules and limits) are kept.
  const config = { ...current, bnb: { ...((current.bnb ?? {}) as Record<string, unknown>), ...s } };
  if (row) await prisma.systemSetting.update({ where: { id: row.id }, data: { config } });
  else await prisma.systemSetting.create({ data: { brandName: "CribSpot Kenya", supportEmail: "support@cribspot.co.ke", config } });
  await audit(req, "BNB_SETTINGS_UPDATED", "SYSTEM_SETTING", row?.id ?? "new", s);
  return bnbConfig();
}

/* ---------------------------------- routes ---------------------------------- */

export const bnbAdminRoutes = Router();
bnbAdminRoutes.use(["/stays", "/hosts", "/reservations", "/stay-disputes", "/bnb"], verifyToken, requireAuth);
const MOD = requirePermission("MODERATE_STAYS");
const VIEW = requirePermission("VIEW_ALL_RESERVATIONS");
const RESOLVE = requirePermission("RESOLVE_RESERVATION_DISPUTES");
const SETTINGS = requirePermission("MANAGE_SETTINGS");

bnbAdminRoutes.get("/stays", MOD, h(async (req, res) => res.json(await listStays(parse(StaysQuerySchema, req.query)))));
bnbAdminRoutes.post("/stays/:id/suspend", MOD, h(async (req, res) => res.json(await suspendStay(req, req.params.id, parse(ReasonBodySchema, req.body).reason))));
bnbAdminRoutes.post("/stays/:id/unsuspend", MOD, h(async (req, res) => res.json(await unsuspendStay(req, req.params.id))));
bnbAdminRoutes.post("/hosts/:id/suspend", MOD, h(async (req, res) => {
  const b = parse(HostSuspendBodySchema, req.body);
  res.json(await suspendHost(req, req.params.id, b.reason, b.until));
}));
bnbAdminRoutes.post("/hosts/:id/unsuspend", MOD, h(async (req, res) => res.json(await unsuspendHost(req, req.params.id))));
bnbAdminRoutes.post("/hosts/:id/review-cleared", MOD, h(async (req, res) => res.json(await clearReview(req, req.params.id))));
bnbAdminRoutes.get("/reservations", VIEW, h(async (req, res) => res.json(await listReservations(parse(ReservationsQuerySchema, req.query)))));
bnbAdminRoutes.get("/reservations/:id", VIEW, h(async (req, res) => res.json(await getReservation(req.params.id))));
bnbAdminRoutes.post("/reservations/:id/cancel", RESOLVE, h(async (req, res) => {
  const b = parse(AdminCancelBodySchema, req.body);
  res.json(await adminCancel(req, req.params.id, b.reason, b.refund));
}));
bnbAdminRoutes.get("/stay-disputes", RESOLVE, h(async (req, res) => res.json(await listDisputes(parse(DisputesQuerySchema, req.query).status))));
bnbAdminRoutes.post("/stay-disputes/:id/decide", RESOLVE, h(async (req, res) => res.json(await decide(req, req.params.id, parse(DecideBodySchema, req.body)))));
bnbAdminRoutes.get("/bnb/queues", VIEW, h(async (_req, res) => res.json(await queues())));
bnbAdminRoutes.get("/bnb/settings", SETTINGS, h(async (_req, res) => res.json(await bnbConfig())));
bnbAdminRoutes.put("/bnb/settings", SETTINGS, h(async (req, res) => res.json(await saveSettings(req, parse(BnbSettingsSchema, req.body)))));

/* ---------------------------------- OpenAPI ---------------------------------- */

const P = z.object({ id: z.string() });
const errs = { 401: errBody("Not signed in."), 403: errBody("Lacks the permission."), 404: errBody("Not found, or BnB is off.") };
const any = z.looseObject({});
const body = (schema: z.ZodType) => ({ body: { required: true, content: { "application/json": { schema } } } });
const ap = (method: "get" | "post" | "put", path: string, perm: string, summary: string, description: string, extra: object) =>
  registry.registerPath({ method, path, tags: ["BnB: admin"], summary, description: `${description} Requires \`${perm}\`. Audited when it changes something.`.trim(), security: bearer, ...extra } as never);

ap("get", "/api/admin/stays", "MODERATE_STAYS", "All stays", "Filter by status or text (title, slug, host email); 50 per page.", { request: { query: StaysQuerySchema }, responses: { 200: okJson(any, "A page of stays."), ...errs } });
ap("post", "/api/admin/stays/{id}/suspend", "MODERATE_STAYS", "Suspend a stay", "Hidden and not bookable; allowances released (not returned); confirmed bookings kept and listed in the queue.", { request: { params: P, ...body(ReasonBodySchema) }, responses: { 200: okJson(any, "Suspended."), 409: errBody("Already suspended."), ...errs } });
ap("post", "/api/admin/stays/{id}/unsuspend", "MODERATE_STAYS", "Lift a stay suspension", "The stay returns as UNPUBLISHED; the host republishes it.", { request: { params: P }, responses: { 200: okJson(any, "Lifted."), 409: errBody("Not suspended."), ...errs } });
ap("post", "/api/admin/hosts/{id}/suspend", "MODERATE_STAYS", "Suspend a host", "Temporary (`until`) or permanent. New requests refused, calendars blocked, listings hidden; confirmed bookings kept and queued.", { request: { params: P, ...body(HostSuspendBodySchema) }, responses: { 200: okJson(any, "Suspended."), 400: errBody("Invalid end date."), ...errs } });
ap("post", "/api/admin/hosts/{id}/unsuspend", "MODERATE_STAYS", "Lift a host suspension", "", { request: { params: P }, responses: { 200: okJson(any, "Lifted."), 409: errBody("Not suspended."), ...errs } });
ap("post", "/api/admin/hosts/{id}/review-cleared", "MODERATE_STAYS", "Clear a host from the cancellation review queue", "", { request: { params: P }, responses: { 200: okJson(any, "Cleared."), 409: errBody("Not flagged."), ...errs } });
ap("get", "/api/admin/reservations", "VIEW_ALL_RESERVATIONS", "Reservations", "Search by code (e.g. CS-7K3Q9P) or status; 50 per page.", { request: { query: ReservationsQuerySchema }, responses: { 200: okJson(any, "A page of reservations."), ...errs } });
ap("get", "/api/admin/reservations/{id}", "VIEW_ALL_RESERVATIONS", "A reservation with its history and disputes", "", { request: { params: P }, responses: { 200: okJson(any, "Reservation."), ...errs } });
ap("post", "/api/admin/reservations/{id}/cancel", "RESOLVE_RESERVATION_DISPUTES", "Cancel a reservation (admin)", "Any unfinished reservation; dates freed; open disputes closed. With `refund` (the guest had paid) the booking goes to CANCELLATION_REFUND_PENDING and ends REFUNDED once the guest confirms or after 7 days.", { request: { params: P, ...body(AdminCancelBodySchema) }, responses: { 200: okJson(any, "Cancelled."), 409: errBody("Already finished."), ...errs } });
ap("get", "/api/admin/stay-disputes", "RESOLVE_RESERVATION_DISPUTES", "Disputes queue", "Oldest first.", { request: { query: DisputesQuerySchema }, responses: { 200: okJson(z.array(any), "Disputes."), ...errs } });
ap("post", "/api/admin/stay-disputes/{id}/decide", "RESOLVE_RESERVATION_DISPUTES", "Decide a dispute", "RESTORE, COMPLETED or CANCELLED_BY_ADMIN (dates freed); optionally suspend the host.", { request: { params: P, ...body(DecideBodySchema) }, responses: { 200: okJson(any, "Decided."), 409: errBody("Already decided."), ...errs } });
ap("get", "/api/admin/bnb/queues", "VIEW_ALL_RESERVATIONS", "Admin queues", "Confirmed bookings of suspended hosts or stays, and hosts flagged by host-side cancellations.", { responses: { 200: okJson(any, "Queues."), ...errs } });
ap("get", "/api/admin/bnb/settings", "MANAGE_SETTINGS", "BnB settings", `Defaults: ${JSON.stringify(BNB_DEFAULTS)}.`, { responses: { 200: okJson(BnbSettingsSchema, "Settings."), ...errs } });
ap("put", "/api/admin/bnb/settings", "MANAGE_SETTINGS", "Update BnB settings", "`enabled: false` turns every other BnB route off at runtime (404); this route stays reachable (behind `FEATURE_BNB` only) so BnB can be turned on again. Review threshold N in D days.", { request: body(BnbSettingsSchema), responses: { 200: okJson(BnbSettingsSchema, "Saved."), ...errs } });
