// backend/src/modules/me/myLists.ts — W7f (A-66): the signed-in user's own lists (additive endpoints).
//   My alerts:   GET  /api/alerts/mine              — my listing alerts (userId = me), paginated
//                POST /api/alerts/mine/{id}/off     — turn one off (same effect as unsubscribing); 404 if not mine
//   Saved stays: GET    /api/stay-favorites/me      — my saved stays, paginated
//                POST   /api/stay-favorites/{stayId} — save (idempotent upsert; a published stay only)
//                DELETE /api/stay-favorites/{stayId} — remove (idempotent)
//                POST   /api/stay-favorites/check   — which of these stay ids I saved
// Ownership is always from the token's user; no other user's rows are ever read or changed.
import { Router, type NextFunction, type Request, type Response } from "express";
import { StayStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { registry, z } from "../../lib/openapi/registry";
import { DomainError } from "../../lib/http/errors";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";

const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const me = (req: Request) => (req as Request & { user?: { id: string } }).user!.id;
const parse = <T>(schema: z.ZodType<T>, v: unknown): T => {
  const r = schema.safeParse(v);
  if (!r.success) throw new DomainError("VALIDATION_ERROR", 400, r.error.issues[0]?.message ?? "The request is invalid.");
  return r.data;
};

/* ----------------------------------------------------------------- Schemas */

export const PageQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(10_000).optional(), perPage: z.coerce.number().int().min(1).max(50).optional() });
const IdParam = z.object({ id: z.string().min(1).max(64) });
const StayIdParam = z.object({ stayId: z.string().min(1).max(64) });

export const MyAlertSchema = registry.register(
  "MyAlert",
  z.object({
    id: z.string(),
    location: z.string().nullable(),
    propertyType: z.string().nullable(),
    minPrice: z.number().int().nullable(),
    maxPrice: z.number().int().nullable(),
    status: z.enum(["PENDING", "ON", "OFF"]).openapi({ description: "PENDING: waiting for the emailed confirmation; ON: confirmed; OFF: turned off or unsubscribed." }),
    createdAt: z.string(),
  })
);
const MyAlertPage = z.object({ items: z.array(MyAlertSchema), total: z.number().int(), page: z.number().int(), perPage: z.number().int() });

export const SavedStaySchema = registry.register(
  "SavedStay",
  z.object({
    stayId: z.string(),
    savedAt: z.string(),
    stay: z.object({ id: z.string(), slug: z.string(), title: z.string(), county: z.string().nullable(), area: z.string().nullable(), stayType: z.string(), nightlyPriceKes: z.number().int(), status: z.string(), coverPhotoUrl: z.string().nullable() }),
  })
);
const SavedStayPage = z.object({ items: z.array(SavedStaySchema), total: z.number().int(), page: z.number().int(), perPage: z.number().int() });
export const CheckStaysBody = registry.register("CheckSavedStaysRequest", z.strictObject({ ids: z.array(z.string().min(1).max(64)).max(100) }));

/* ---------------------------------------------------------------- Services */

type AlertRow = { id: string; location: string | null; propertyType: string | null; minPrice: number | null; maxPrice: number | null; confirmedAt: Date | null; unsubscribedAt: Date | null; createdAt: Date };
export const alertStatus = (a: Pick<AlertRow, "confirmedAt" | "unsubscribedAt">) => (a.unsubscribedAt ? "OFF" : a.confirmedAt ? "ON" : "PENDING");

export async function myAlerts(userId: string, page = 1, perPage = 20) {
  const where = { userId };
  const [rows, total] = await Promise.all([
    prisma.alert.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * perPage, take: perPage, select: { id: true, location: true, propertyType: true, minPrice: true, maxPrice: true, confirmedAt: true, unsubscribedAt: true, createdAt: true } }),
    prisma.alert.count({ where }),
  ]);
  return { items: rows.map((a: AlertRow) => ({ id: a.id, location: a.location, propertyType: a.propertyType, minPrice: a.minPrice, maxPrice: a.maxPrice, status: alertStatus(a), createdAt: a.createdAt.toISOString() })), total, page, perPage };
}

/** Same effect as the email's unsubscribe link (consent.service unsubscribeAlert); only the owner's own alert. */
export async function turnOffMyAlert(userId: string, id: string) {
  const a = await prisma.alert.findFirst({ where: { id, userId } });
  if (!a) throw new DomainError("NOT_FOUND", 404, "Alert not found.");
  if (!a.unsubscribedAt) await prisma.alert.update({ where: { id: a.id }, data: { unsubscribedAt: new Date(), confirmTokenHash: null } });
  return { id: a.id, status: "OFF" as const };
}

export async function mySavedStays(userId: string, page = 1, perPage = 20) {
  const where = { userId };
  const [rows, total] = await Promise.all([
    prisma.stayFavorite.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * perPage,
      take: perPage,
      include: { stay: { select: { id: true, slug: true, title: true, county: true, area: true, stayType: true, nightlyPriceKes: true, status: true, photos: { orderBy: { position: "asc" }, take: 1, select: { url: true } } } } },
    }),
    prisma.stayFavorite.count({ where }),
  ]);
  return {
    items: rows.map((f) => ({
      stayId: f.stayId,
      savedAt: f.createdAt.toISOString(),
      stay: { id: f.stay.id, slug: f.stay.slug, title: f.stay.title, county: f.stay.county, area: f.stay.area, stayType: f.stay.stayType, nightlyPriceKes: f.stay.nightlyPriceKes, status: f.stay.status, coverPhotoUrl: f.stay.photos[0]?.url ?? null },
    })),
    total,
    page,
    perPage,
  };
}

export async function saveStay(userId: string, stayId: string) {
  const stay = await prisma.stayListing.findFirst({ where: { id: stayId, status: StayStatus.PUBLISHED }, select: { id: true } });
  if (!stay) throw new DomainError("NOT_FOUND", 404, "Stay not found.");
  await prisma.stayFavorite.upsert({ where: { userId_stayId: { userId, stayId } }, update: {}, create: { userId, stayId } });
  return { stayId, saved: true };
}

export async function removeSavedStay(userId: string, stayId: string) {
  await prisma.stayFavorite.deleteMany({ where: { userId, stayId } });
  return { stayId, saved: false };
}

export async function checkSavedStays(userId: string, ids: string[]) {
  if (!ids.length) return { saved: [] as string[] };
  const rows = await prisma.stayFavorite.findMany({ where: { userId, stayId: { in: ids } }, select: { stayId: true } });
  return { saved: rows.map((r) => r.stayId) };
}

/* ------------------------------------------------------------------ Routes */

export const myListRoutes = Router();
const auth = [verifyToken, requireAuth];
myListRoutes.get("/alerts/mine", ...auth, h(async (req, res) => {
  const q = parse(PageQuery, req.query);
  res.json(await myAlerts(me(req), q.page, q.perPage));
}));
myListRoutes.post("/alerts/mine/:id/off", ...auth, h(async (req, res) => res.json(await turnOffMyAlert(me(req), parse(IdParam, req.params).id))));
myListRoutes.get("/stay-favorites/me", ...auth, h(async (req, res) => {
  const q = parse(PageQuery, req.query);
  res.json(await mySavedStays(me(req), q.page, q.perPage));
}));
myListRoutes.post("/stay-favorites/check", ...auth, h(async (req, res) => res.json(await checkSavedStays(me(req), parse(CheckStaysBody, req.body).ids))));
myListRoutes.post("/stay-favorites/:stayId", ...auth, h(async (req, res) => res.json(await saveStay(me(req), parse(StayIdParam, req.params).stayId))));
myListRoutes.delete("/stay-favorites/:stayId", ...auth, h(async (req, res) => res.json(await removeSavedStay(me(req), parse(StayIdParam, req.params).stayId))));

/* ----------------------------------------------------------------- OpenAPI */

const err = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
const json = (schema: z.ZodTypeAny, d: string) => ({ description: d, content: { "application/json": { schema } } });
const common = { 401: err("Not signed in."), 403: err("Account banned or deactivated.") };
const sec = [{ bearerAuth: [] }];
registry.registerPath({ method: "get", path: "/api/alerts/mine", tags: ["Alerts"], summary: "My listing alerts", description: "W7f. The signed-in user's own alerts (created while signed in), newest first, with their status.", security: sec, request: { query: PageQuery }, responses: { 200: json(MyAlertPage, "A page of my alerts."), 400: err("Invalid query."), ...common } });
registry.registerPath({ method: "post", path: "/api/alerts/mine/{id}/off", tags: ["Alerts"], summary: "Turn off one of my alerts", description: "W7f. Same effect as the email's unsubscribe link. Idempotent. 404 for an alert that is not the caller's.", security: sec, request: { params: IdParam }, responses: { 200: json(z.object({ id: z.string(), status: z.literal("OFF") }), "Turned off."), 404: err("Not found or not yours."), ...common } });
registry.registerPath({ method: "get", path: "/api/stay-favorites/me", tags: ["Favourites"], summary: "My saved stays", description: "W7f. BnB stays the signed-in user saved, newest first.", security: sec, request: { query: PageQuery }, responses: { 200: json(SavedStayPage, "A page of saved stays."), 400: err("Invalid query."), ...common } });
registry.registerPath({ method: "post", path: "/api/stay-favorites/check", tags: ["Favourites"], summary: "Which of these stays I saved", description: "W7f. For hearts on stay cards: returns the subset of the given ids (at most 100) the caller saved.", security: sec, request: { body: { required: true, content: { "application/json": { schema: CheckStaysBody } } } }, responses: { 200: json(z.object({ saved: z.array(z.string()) }), "The saved ids."), 400: err("Invalid body."), ...common } });
registry.registerPath({ method: "post", path: "/api/stay-favorites/{stayId}", tags: ["Favourites"], summary: "Save a stay", description: "W7f. Idempotent (saving twice keeps one). Only a published stay can be saved.", security: sec, request: { params: StayIdParam }, responses: { 200: json(z.object({ stayId: z.string(), saved: z.literal(true) }), "Saved."), 404: err("Stay not found or not published."), ...common } });
registry.registerPath({ method: "delete", path: "/api/stay-favorites/{stayId}", tags: ["Favourites"], summary: "Remove a saved stay", description: "W7f. Idempotent.", security: sec, request: { params: StayIdParam }, responses: { 200: json(z.object({ stayId: z.string(), saved: z.literal(false) }), "Removed."), ...common } });
