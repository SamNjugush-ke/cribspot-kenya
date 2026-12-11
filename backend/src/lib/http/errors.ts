// backend/src/lib/http/errors.ts — DomainError and the global error handler (T-011, E-7).
import type { NextFunction, Request, Response } from "express";
import { logger } from "../logger";

/** Thrown by services; mapped to the E-7 envelope by errorHandler. */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    public readonly safeMessage: string,
    public readonly details?: unknown
  ) {
    super(safeMessage);
    this.name = "DomainError";
  }
}

export type ErrorEnvelope = {
  error: { code: string; message: string; details?: unknown; requestId: string };
};

/** Known 4xx errors raised by Express middleware (body parsing). */
const CLIENT_ERRORS: Record<string, { code: string; message: string }> = {
  "entity.parse.failed": { code: "INVALID_JSON", message: "The request body is not valid JSON." },
  "entity.too.large": { code: "PAYLOAD_TOO_LARGE", message: "The request body is too large." },
  "encoding.unsupported": { code: "UNSUPPORTED_ENCODING", message: "The request encoding is not supported." },
  "charset.unsupported": { code: "UNSUPPORTED_CHARSET", message: "The request charset is not supported." },
};

function envelope(res: Response, status: number, code: string, message: string, details?: unknown) {
  const body: ErrorEnvelope = {
    error: { code, message, ...(details !== undefined ? { details } : {}), requestId: String(res.locals.requestId ?? "") },
  };
  return res.status(status).json(body);
}

/**
 * Mounted last. Errors already handled by controllers never reach it; existing
 * response shapes are unchanged. No stack trace or internal message is ever sent.
 */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);

  if (err instanceof DomainError) {
    return envelope(res, err.httpStatus, err.code, err.safeMessage, err.details);
  }

  // T-059: multer's size and count limits are the client's fault, not a server error (docs say 413/400).
  const m = err as { name?: unknown; code?: unknown };
  if (m?.name === "MulterError") {
    if (m.code === "LIMIT_FILE_SIZE") return envelope(res, 413, "FILE_TOO_LARGE", "The file is too large.");
    return envelope(res, 400, "UPLOAD_REJECTED", "The upload could not be accepted. Send one file in the expected field.");
  }

  const e = err as { status?: unknown; statusCode?: unknown; type?: unknown; expose?: unknown };
  const status = typeof e?.status === "number" ? e.status : typeof e?.statusCode === "number" ? e.statusCode : 500;
  if (status >= 400 && status < 500 && e?.expose === true) {
    const known = typeof e.type === "string" ? CLIENT_ERRORS[e.type] : undefined;
    return envelope(res, status, known?.code ?? "BAD_REQUEST", known?.message ?? "The request could not be processed.");
  }

  logger.error({ err, requestId: res.locals.requestId, method: req.method, path: req.path }, "unhandled error");
  return envelope(res, 500, "INTERNAL_ERROR", "Something went wrong. Please try again.");
}
