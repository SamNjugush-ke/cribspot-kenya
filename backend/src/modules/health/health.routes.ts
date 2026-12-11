// backend/src/modules/health/health.routes.ts — W7-4 (T-123): readiness, metrics and the admin System health view.
import { createHash, timingSafeEqual } from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { registry, z } from "../../lib/openapi/registry";
import { env } from "../../config/env";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { metricsText, readiness } from "./health.service";

export const healthRoutes = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const staff = [verifyToken, requireAuth, requirePermission("VIEW_SYSTEM_LOGS")];

/** Public: ready or not, and each check's status — no counts or details. */
healthRoutes.get("/health/ready", h(async (_req, res) => {
  const r = await readiness();
  res.status(r.ready ? 200 : 503).json({ ready: r.ready, status: r.status, checks: r.checks.map((c) => ({ key: c.key, status: c.status })) });
}));

const digest = (s: string) => createHash("sha256").update(s).digest();
function metricsTokenOk(req: Request): boolean {
  const given = req.header("x-metrics-token");
  return !!(env.METRICS_TOKEN && given && timingSafeEqual(digest(given), digest(env.METRICS_TOKEN)));
}
/** A scraper with X-Metrics-Token, or signed-in staff with VIEW_SYSTEM_LOGS (the staff checks run in order otherwise). */
function metricsAccess(req: Request, res: Response, next: NextFunction) {
  if (metricsTokenOk(req)) return next();
  let i = 0;
  const run = (err?: unknown): void => {
    if (err) return next(err);
    const mw = staff[i++];
    if (!mw) return next();
    mw(req, res, run);
  };
  run();
}
healthRoutes.get("/metrics", metricsAccess, h(async (_req, res) => res.type("text/plain; version=0.0.4").send(await metricsText())));

healthRoutes.get("/admin/system-health", ...staff, h(async (_req, res) => res.json(await readiness())));

/* ------------------------------------- docs ------------------------------------- */

const CheckSchema = z.object({ key: z.string(), label: z.string(), status: z.enum(["ok", "warn", "fail"]), message: z.string(), value: z.union([z.number(), z.string()]).nullable().optional() });
const errJson = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
registry.registerPath({
  method: "get",
  path: "/api/health/ready",
  tags: ["Health"],
  summary: "API readiness",
  description: "200 when the database answers, the scheduler is alive (the every-minute BnB timers job started recently, or the API is still starting) and the ledger invariant holds; 503 otherwise. Checks: database, timers, reconcile, ledger, outbox (a backlog is a warning, not a failure). Statuses only; details are on `GET /api/admin/system-health`.",
  responses: {
    200: { description: "Ready.", content: { "application/json": { schema: z.object({ ready: z.boolean(), status: z.enum(["ok", "warn", "fail"]), checks: z.array(z.object({ key: z.string(), status: z.enum(["ok", "warn", "fail"]) })) }) } } },
    503: { description: "Not ready (same body)." },
  },
});
registry.registerPath({
  method: "get",
  path: "/api/metrics",
  tags: ["Health"],
  summary: "Metrics (Prometheus text)",
  description: "Request counts and latency by route pattern, M-PESA results by flow and code (final or provisional), scheduled job runs and durations, job heartbeats, ledger invariant status, outbox backlog and withdrawals waiting. A scraper sends `X-Metrics-Token` (env `METRICS_TOKEN`); otherwise a signed-in user with `VIEW_SYSTEM_LOGS`. Counters reset when the API restarts.",
  security: [{ bearerAuth: [] }],
  responses: { 200: { description: "Prometheus exposition format.", content: { "text/plain": { schema: z.string() } } }, 401: errJson("No token."), 403: errJson("Missing `VIEW_SYSTEM_LOGS`.") },
});
registry.registerPath({
  method: "get",
  path: "/api/admin/system-health",
  tags: ["Health"],
  summary: "System health (admin)",
  description: "`VIEW_SYSTEM_LOGS`. Every readiness check in plain words, with its value (last run time, backlog size, ledger problems).",
  security: [{ bearerAuth: [] }],
  responses: { 200: { description: "Checks.", content: { "application/json": { schema: z.object({ ready: z.boolean(), status: z.enum(["ok", "warn", "fail"]), checks: z.array(CheckSchema) }) } } }, 401: errJson("Not signed in."), 403: errJson("Missing `VIEW_SYSTEM_LOGS`.") },
});
