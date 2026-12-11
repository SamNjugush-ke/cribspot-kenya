// backend/src/modules/stays/public.routes.ts — public stays, mounted at /api/stays (behind the BnB flag).
import { Router } from "express";
import { h, parse } from "./http";
import { AvailabilityQuerySchema, QuoteQuerySchema, SearchQuerySchema, StayContactRevealBodySchema } from "./public.schemas";
import { optionalVerifyToken } from "../../middlewares/optionalVerifyToken";
import { revealStayPhone } from "../properties/contactReveal.service";
import { DomainError } from "../../lib/http/errors";
import * as pub from "./public.service";

export const publicStayRoutes = Router();

publicStayRoutes.get("/", h(async (req, res) => res.json(await pub.search(parse(SearchQuerySchema, req.query)))));
publicStayRoutes.get("/:id/availability", h(async (req, res) => {
  const q = parse(AvailabilityQuerySchema, req.query);
  res.json(await pub.availability(req.params.id, q.from, q.to));
}));
publicStayRoutes.get("/:id/quote", h(async (req, res) => {
  const q = parse(QuoteQuerySchema, req.query);
  res.json(await pub.quote(req.params.id, q.checkIn, q.checkOut, q.guests));
}));
// CF-3 (A-54): the host's phone behind the eye; rate-limited and recorded as a lead in the service.
publicStayRoutes.post("/:id/contact-reveal", optionalVerifyToken, h(async (req, res) => {
  parse(StayContactRevealBodySchema, req.body);
  const r = await revealStayPhone({ stayId: req.params.id, ip: req.ip, userId: req.user?.id ?? null });
  if (r.kind === "NOT_FOUND") throw new DomainError("NOT_FOUND", 404, "Stay not found.");
  if (r.kind === "NOT_AVAILABLE") throw new DomainError("CONTACT_NOT_AVAILABLE", 404, "The host has not shared a phone number.");
  if (r.kind === "RATE_LIMITED") throw new DomainError("RATE_LIMITED", 429, "Too many requests. Please try again later.");
  res.json({ channel: "phone", value: r.value });
}));
publicStayRoutes.get("/:idOrSlug", h(async (req, res) => res.json(await pub.getPublicStay(req.params.idOrSlug))));
