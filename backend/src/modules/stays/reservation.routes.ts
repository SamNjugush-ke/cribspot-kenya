// backend/src/modules/stays/reservation.routes.ts — the guest side of BnB reservations, mounted at
// /api/reservations (behind the BnB flag). Signed-in, not banned users; access checked per reservation.
import { Router } from "express";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { DomainError } from "../../lib/http/errors";
import { h, parse, uid } from "./http";
import { revealInstructions } from "./paymentMethods";
import { startStayPayment } from "./stayPayment.service";
import * as engine from "./reservation.service";
import { CancelBodySchema, DisputeBodySchema, IdempotencyHeaderSchema, PaymentSubmittedBodySchema, RefundConfirmationBodySchema, RequestBodySchema, StkPayBodySchema } from "./reservation.schemas";

export const reservationRoutes = Router();
reservationRoutes.use(verifyToken, requireAuth);

reservationRoutes.get("/:id/payment-instructions", h(async (req, res) => res.json(await revealInstructions(uid(req), req.params.id))));

reservationRoutes.post("/", h(async (req, res) => {
  const key = IdempotencyHeaderSchema.safeParse({ "idempotency-key": req.get("idempotency-key") });
  if (!key.success) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", 400, "Send a new random Idempotency-Key header (16–128 letters, digits, - or _) with each booking attempt.");
  const out = await engine.requestStay(uid(req), key.data["idempotency-key"], parse(RequestBodySchema, req.body));
  res.status(out.replayed ? 200 : 201).json(out.reservation);
}));
// W6 (A-55): "Pay KES X with M-PESA" — an STK prompt to the guest's phone (pay now through CribSpot).
reservationRoutes.post("/:id/pay", h(async (req, res) => {
  const out = await startStayPayment(uid(req), req.params.id, parse(StkPayBodySchema, req.body).phone, req.get("idempotency-key") ?? "");
  res.status(out.replay ? 200 : 201).json(out.payment);
}));
reservationRoutes.get("/mine", h(async (req, res) => res.json(await engine.listGuestReservations(uid(req)))));
reservationRoutes.get("/:id", h(async (req, res) => res.json(await engine.getGuestReservation(uid(req), req.params.id))));
reservationRoutes.post("/:id/payment-submitted", h(async (req, res) => res.json(await engine.submitPayment(uid(req), req.params.id, parse(PaymentSubmittedBodySchema, req.body).reference))));
reservationRoutes.get("/:id/cancellation-quote", h(async (req, res) => res.json(await engine.guestCancellationQuote(uid(req), req.params.id))));
reservationRoutes.post("/:id/cancel", h(async (req, res) => res.json(await engine.cancel("GUEST", uid(req), req.params.id, parse(CancelBodySchema, req.body)))));
reservationRoutes.post("/:id/refund-confirmation", h(async (req, res) => {
  const b = parse(RefundConfirmationBodySchema, req.body);
  res.json(await engine.refundConfirmation(uid(req), req.params.id, b.received, b.statement));
}));
reservationRoutes.post("/:id/disputes", h(async (req, res) => {
  const b = parse(DisputeBodySchema, req.body);
  res.json(await engine.openDispute("GUEST", uid(req), req.params.id, b.statement, b.evidence));
}));
