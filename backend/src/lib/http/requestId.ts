// backend/src/lib/http/requestId.ts — X-Request-Id on every request (T-011).
import { randomUUID } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { contextStore } from "../observability/context";
import { httpDuration, httpRequests } from "../observability/metrics";

const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Reuses a well-formed incoming X-Request-Id, otherwise generates one; echoes it on the response. W7-4: the rest
 * of the request runs inside the request context (the logger adds the id to every line), and the request is
 * counted and timed by route pattern (never by raw URL, so ids and tokens never become metric labels).
 */
export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header("x-request-id");
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = id;
  res.setHeader("X-Request-Id", id);
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const route = req.route?.path ? `${req.baseUrl}${String(req.route.path)}` : "unmatched";
    const labels = { method: req.method, route, status: `${Math.floor(res.statusCode / 100)}xx` };
    httpRequests.inc(labels);
    httpDuration.observe(labels, Number(process.hrtime.bigint() - started) / 1e9);
  });
  contextStore.run({ requestId: id }, next);
}
