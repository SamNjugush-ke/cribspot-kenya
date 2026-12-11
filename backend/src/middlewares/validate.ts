// backend/src/middlewares/validate.ts — Zod request validation (T-012).
// Rejects invalid requests before they reach controllers. By default it answers with the
// E-7 envelope (400 VALIDATION_ERROR); existing endpoints pass `onError` to keep their
// historical error body unchanged (SC-9).
import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

export type RequestSchemas = { body?: ZodType; query?: ZodType; params?: ZodType };

export const validate =
  (schemas: RequestSchemas, opts: { onError?: (req: Request, res: Response) => unknown } = {}) =>
  (req: Request, res: Response, next: NextFunction) => {
    const issues: { location: string; path: string; message: string }[] = [];
    for (const location of ["params", "query", "body"] as const) {
      const schema = schemas[location];
      if (!schema) continue;
      const result = schema.safeParse(req[location]);
      if (!result.success) {
        for (const i of result.error.issues) {
          issues.push({ location, path: i.path.join("."), message: i.message });
        }
      }
    }
    if (issues.length === 0) return next();
    if (opts.onError) return opts.onError(req, res);
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "The request is invalid.",
        details: issues,
        requestId: String(res.locals.requestId ?? ""),
      },
    });
  };
