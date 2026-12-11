// backend/src/modules/stays/host.routes.ts — the host's BnB workspace API, mounted at /api/host
// (behind the BnB flag). Every route: signed in, not banned, MANAGE_OWN_STAYS; ownership in services.
import { Router } from "express";
import multer from "multer";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { h, parse, uid } from "./http";
import { CreateStayBodySchema, PhotoOrderBodySchema, UpdateStayBodySchema } from "./stay.schemas";
import * as stays from "./stay.service";
import * as methods from "./paymentMethods";
import * as pub from "./public.service";
import { BlockBodySchema } from "./public.schemas";
import * as engine from "./reservation.service";
import { payNowQuote } from "./stayPayment.service";
import { AcceptBodySchema, CancelBodySchema, DeclineBodySchema, DisputeBodySchema, HostListQuerySchema, PaymentOutcomeBodySchema, ReversalBodySchema } from "./reservation.schemas";
import { overduePaymentConfirmations, isSuspended } from "./hostStatus";
import prisma from "../../utils/prisma";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

export const hostRoutes = Router();
hostRoutes.use(verifyToken, requireAuth, requirePermission("MANAGE_OWN_STAYS"));

hostRoutes.get("/stays", h(async (req, res) => res.json(await stays.listMyStays(uid(req)))));
hostRoutes.post("/stays", h(async (req, res) => res.status(201).json(await stays.createStay(uid(req), parse(CreateStayBodySchema, req.body)))));
hostRoutes.get("/stays/:id", h(async (req, res) => res.json(await stays.getMyStay(uid(req), req.params.id))));
hostRoutes.patch("/stays/:id", h(async (req, res) => res.json(await stays.updateStay(uid(req), req.params.id, parse(UpdateStayBodySchema, req.body)))));
hostRoutes.delete("/stays/:id", h(async (req, res) => res.json(await stays.archiveStay(uid(req), req.params.id))));
hostRoutes.post("/stays/:id/publish", h(async (req, res) => res.json(await stays.publishStay(uid(req), req.params.id))));
hostRoutes.post("/stays/:id/unpublish", h(async (req, res) => res.json(await stays.unpublishStay(uid(req), req.params.id))));
hostRoutes.post("/stays/:id/feature", h(async (req, res) => res.json(await stays.featureStay(uid(req), req.params.id, true))));
hostRoutes.post("/stays/:id/unfeature", h(async (req, res) => res.json(await stays.featureStay(uid(req), req.params.id, false))));
hostRoutes.post(
  "/stays/:id/photos",
  upload.single("file"),
  h(async (req, res) => res.status(201).json(await stays.addPhoto(uid(req), req.params.id, req.file, typeof req.body?.alt === "string" ? req.body.alt : undefined)))
);
hostRoutes.delete("/stays/:id/photos/:photoId", h(async (req, res) => res.json(await stays.removePhoto(uid(req), req.params.id, req.params.photoId))));
hostRoutes.put("/stays/:id/photos/order", h(async (req, res) => res.json(await stays.reorderPhotos(uid(req), req.params.id, parse(PhotoOrderBodySchema, req.body).photoIds))));

hostRoutes.get("/payment-methods", h(async (req, res) => res.json(await methods.listMethods(uid(req)))));
hostRoutes.post("/payment-methods", h(async (req, res) => res.status(201).json(await methods.createMethod(uid(req), parse(methods.PaymentMethodInputSchema, req.body)))));
hostRoutes.put("/payment-methods/:id", h(async (req, res) => res.json(await methods.updateMethod(uid(req), req.params.id, parse(methods.PaymentMethodInputSchema, req.body)))));
hostRoutes.delete("/payment-methods/:id", h(async (req, res) => res.json(await methods.deleteMethod(uid(req), req.params.id))));

hostRoutes.get("/stays/:id/blocks", h(async (req, res) => res.json(await pub.listBlocks(uid(req), req.params.id))));
hostRoutes.post("/stays/:id/blocks", h(async (req, res) => {
  const b = parse(BlockBodySchema, req.body);
  res.status(201).json(await pub.addBlock(uid(req), req.params.id, b.startDate, b.endDate, b.note));
}));
hostRoutes.delete("/stays/:id/blocks/:blockId", h(async (req, res) => res.json(await pub.removeBlock(uid(req), req.params.id, req.params.blockId))));

hostRoutes.get("/status", h(async (req, res) => {
  const id = uid(req);
  const overdue = await overduePaymentConfirmations(id);
  const u = await prisma.user.findUniqueOrThrow({ where: { id }, select: { hostSuspendedAt: true, hostSuspendedUntil: true, hostReviewFlaggedAt: true } });
  res.json({
    takingBookings: overdue.length === 0,
    overdue: overdue.map((o) => ({ ...o, hostConfirmDueAt: o.hostConfirmDueAt ? o.hostConfirmDueAt.toISOString() : null })),
    suspended: isSuspended(u),
    suspendedUntil: u.hostSuspendedUntil ? u.hostSuspendedUntil.toISOString() : null,
    reviewFlagged: !!u.hostReviewFlaggedAt,
  });
}));
hostRoutes.get("/reservations", h(async (req, res) => res.json(await engine.listHostReservations(uid(req), parse(HostListQuerySchema, req.query).status))));
hostRoutes.get("/reservations/:id", h(async (req, res) => res.json(await engine.getHostReservation(uid(req), req.params.id))));
hostRoutes.get("/reservations/:id/pay-now-quote", h(async (req, res) => res.json(await payNowQuote(uid(req), req.params.id))));
hostRoutes.post("/reservations/:id/accept", h(async (req, res) => res.json(await engine.accept(uid(req), req.params.id, parse(AcceptBodySchema, req.body).paymentMode))));
hostRoutes.post("/reservations/:id/decline", h(async (req, res) => res.json(await engine.decline(uid(req), req.params.id, parse(DeclineBodySchema, req.body).reason))));
hostRoutes.post("/reservations/:id/confirm-payment", h(async (req, res) => res.json(await engine.confirmPayment(uid(req), req.params.id))));
hostRoutes.post("/reservations/:id/decline-payment", h(async (req, res) => res.json(await engine.declinePayment(uid(req), req.params.id, parse(ReversalBodySchema, req.body).reversalReference))));
hostRoutes.post("/reservations/:id/record-reversal", h(async (req, res) => res.json(await engine.recordReversal(uid(req), req.params.id, parse(ReversalBodySchema, req.body).reversalReference))));
hostRoutes.post("/reservations/:id/cancel", h(async (req, res) => res.json(await engine.cancel("HOST", uid(req), req.params.id, parse(CancelBodySchema, req.body)))));
hostRoutes.post("/reservations/:id/no-show", h(async (req, res) => res.json(await engine.noShow(uid(req), req.params.id))));
hostRoutes.post("/reservations/:id/payment-outcome", h(async (req, res) => res.json(await engine.paymentOutcome(uid(req), req.params.id, parse(PaymentOutcomeBodySchema, req.body).paid))));
hostRoutes.post("/reservations/:id/disputes", h(async (req, res) => {
  const b = parse(DisputeBodySchema, req.body);
  res.json(await engine.openDispute("HOST", uid(req), req.params.id, b.statement, b.evidence));
}));
