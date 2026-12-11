// backend/src/modules/analytics/events.ts — W7-5 (T-124): first-party funnel events, ids only.
//
// Browser events (hub choice, search, listing view) arrive at POST /api/events and are sent by the web app ONLY
// after the visitor accepts analytics (consent banner). Server events record a visitor's own completed actions
// (contact revealed, enquiry sent, stay requested, host accepted, payment started/succeeded/failed, withdrawal
// requested) with ids only. No IP, user agent, name, email or phone is stored. Events older than
// `analytics.eventRetentionDays` are deleted nightly. No third-party tracker is involved.
import { Router, type Request, type Response, type NextFunction } from "express";
import rateLimit from "express-rate-limit";
import prisma from "../../utils/prisma";
import { logger } from "../../lib/logger";
import { registry, z } from "../../lib/openapi/registry";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { getRules } from "../settings/platformRules";

export const BROWSER_EVENTS = ["hub_service_chosen", "search", "listing_viewed"] as const;
export const SERVER_EVENTS = ["contact_revealed", "enquiry_sent", "stay_requested", "host_accepted", "payment_started", "payment_succeeded", "payment_failed", "withdrawal_requested"] as const;
export type EventName = (typeof BROWSER_EVENTS)[number] | (typeof SERVER_EVENTS)[number];
export type Service = "RENTALS" | "BNB" | "SALE";

/** Record a server event. Never throws and never delays the caller's response (fire and forget). */
export function trackServer(name: (typeof SERVER_EVENTS)[number], e: { service: Service; userId?: string | null; subjectId?: string | null }): void {
  prisma.analyticsEvent
    .create({ data: { name, service: e.service, source: "SERVER", userId: e.userId ?? null, subjectId: e.subjectId ?? null } })
    .catch((err: unknown) => logger.warn({ event: name, err: { name: (err as Error)?.name } }, "[analytics] event not recorded"));
}

/** Nightly: delete events past the retention period. */
export async function purgeOldEvents(now = new Date()): Promise<number> {
  const days = (await getRules()).analytics.eventRetentionDays;
  const { count } = await prisma.analyticsEvent.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - days * 86_400_000) } } });
  if (count) logger.info({ count, days }, "[analytics] old events deleted");
  return count;
}

const STEPS: Record<"RENTALS" | "BNB", Array<{ name: EventName; label: string }>> = {
  RENTALS: [
    { name: "hub_service_chosen", label: "Chose Rentals on the home page" },
    { name: "search", label: "Searched rentals" },
    { name: "listing_viewed", label: "Viewed a rental" },
    { name: "contact_revealed", label: "Revealed a lister's contact" },
    { name: "enquiry_sent", label: "Sent an enquiry" },
  ],
  BNB: [
    { name: "hub_service_chosen", label: "Chose BnB Stays on the home page" },
    { name: "search", label: "Searched stays" },
    { name: "listing_viewed", label: "Viewed a stay" },
    { name: "stay_requested", label: "Requested a stay" },
    { name: "host_accepted", label: "Host accepted" },
    { name: "payment_started", label: "Started paying with M-PESA" },
    { name: "payment_succeeded", label: "Paid" },
  ],
};

export async function funnel(service: "RENTALS" | "BNB", from: Date, to: Date) {
  const where = { service, createdAt: { gte: from, lt: to } };
  const grouped = await prisma.analyticsEvent.groupBy({ by: ["name"], where, _count: { _all: true } });
  const count = (n: string) => grouped.find((g) => g.name === n)?._count._all ?? 0;
  const steps = STEPS[service].map((s) => ({ ...s, count: count(s.name) }));
  const extra =
    service === "BNB"
      ? [
          { name: "payment_failed", label: "M-PESA payments that failed", count: count("payment_failed") },
          { name: "withdrawal_requested", label: "Host withdrawals requested", count: (await prisma.analyticsEvent.count({ where: { name: "withdrawal_requested", createdAt: { gte: from, lt: to } } })) },
        ]
      : [];
  return { service, from: from.toISOString(), to: to.toISOString(), steps, extra };
}

/* ------------------------------------- routes ------------------------------------- */

export const analyticsEventRoutes = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const eventLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, message: { message: "Too many events.", code: "RATE_LIMITED" } });

export const BrowserEventSchema = registry.register(
  "BrowserAnalyticsEvent",
  z.strictObject({
    name: z.enum(BROWSER_EVENTS),
    service: z.enum(["RENTALS", "BNB", "SALE"]),
    sessionId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).openapi({ description: "A random id the browser keeps for the visit (no personal data)." }),
    subjectId: z.string().max(64).regex(/^[A-Za-z0-9_-]+$/).optional().openapi({ description: "The listing or stay id viewed, when there is one." }),
  })
);

analyticsEventRoutes.post("/events", eventLimiter, h(async (req, res) => {
  const p = BrowserEventSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid event.", requestId: res.locals.requestId } });
  await prisma.analyticsEvent.create({ data: { name: p.data.name, service: p.data.service, source: "BROWSER", sessionId: p.data.sessionId, subjectId: p.data.subjectId ?? null } });
  res.status(204).end();
}));

const FunnelQuery = z.object({ service: z.enum(["RENTALS", "BNB"]), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
analyticsEventRoutes.get("/admin/analytics/funnel", verifyToken, requireAuth, requirePermission("VIEW_ANALYTICS"), h(async (req, res) => {
  const q = FunnelQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Choose RENTALS or BNB and dates as YYYY-MM-DD.", requestId: res.locals.requestId } });
  const to = q.data.to ? new Date(`${q.data.to}T00:00:00+03:00`) : new Date();
  const toEnd = q.data.to ? new Date(to.getTime() + 86_400_000) : to;
  const from = q.data.from ? new Date(`${q.data.from}T00:00:00+03:00`) : new Date(toEnd.getTime() - 30 * 86_400_000);
  res.json(await funnel(q.data.service, from, toEnd));
}));

const errJson = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
registry.registerPath({
  method: "post",
  path: "/api/events",
  tags: ["Analytics"],
  summary: "Record a browser funnel event (with consent)",
  description: "First-party analytics (T-124). The web app sends hub choice, search and listing views only after the visitor accepts analytics. Ids only; no IP or user agent is stored. Rate-limited (120 per minute per visitor).",
  request: { body: { required: true, content: { "application/json": { schema: BrowserEventSchema } } } },
  responses: { 204: { description: "Recorded." }, 400: errJson("Invalid event."), 429: errJson("Too many events.") },
});
registry.registerPath({
  method: "get",
  path: "/api/admin/analytics/funnel",
  tags: ["Analytics"],
  summary: "Funnel for Rentals or BnB Stays",
  description: "`VIEW_ANALYTICS`. Event counts per funnel step between two Nairobi dates (default: the last 30 days). Browser steps count only visitors who accepted analytics.",
  security: [{ bearerAuth: [] }],
  request: { query: FunnelQuery },
  responses: {
    200: { description: "Steps.", content: { "application/json": { schema: z.object({ service: z.string(), from: z.string(), to: z.string(), steps: z.array(z.object({ name: z.string(), label: z.string(), count: z.number().int() })), extra: z.array(z.object({ name: z.string(), label: z.string(), count: z.number().int() })) }) } } },
    400: errJson("Invalid query."),
    401: errJson("Not signed in."),
    403: errJson("Missing `VIEW_ANALYTICS`."),
  },
});
