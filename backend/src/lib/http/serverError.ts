// T-047 (R-M6, R-M11): one way to answer an unexpected failure. The client gets a fixed message
// under the endpoint's existing key (SC-9); the log gets the error's name and code with the
// request id — never the error object, its message or stack (they can carry PII or internals).
import type { Response } from "express";
import { logger } from "../logger";

/** Safe, structured description of an error for logs. */
export function errInfo(err: unknown): { name?: string; code?: string | number } {
  if (!err || typeof err !== "object") return { name: typeof err };
  const e = err as { name?: unknown; code?: unknown };
  return {
    name: typeof e.name === "string" ? e.name : undefined,
    code: typeof e.code === "string" || typeof e.code === "number" ? e.code : undefined,
  };
}

/** Logs `err` safely and answers 500 with `{ [key]: message }`. */
export function serverError(res: Response, message: string, err: unknown, key: "message" | "error" = "message") {
  logger.error({ requestId: res.locals?.requestId, err: errInfo(err) }, message);
  return res.status(500).json({ [key]: message });
}

/** Logs `err` safely without answering (for code that answers on its own). */
export function logError(context: string, err: unknown) {
  logger.error({ err: errInfo(err) }, context);
}
