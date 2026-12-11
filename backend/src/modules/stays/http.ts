// backend/src/modules/stays/http.ts — small helpers for the BnB routes (E-7 errors via DomainError).
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodType, z } from "zod";
import { DomainError } from "../../lib/http/errors";

/** Wraps an async handler so thrown DomainErrors reach the global error handler (E-7 envelope). */
export const h =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

/** Parses input with a Zod schema; 400 VALIDATION_ERROR with details otherwise. */
export function parse<S extends ZodType>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data as z.infer<S>;
  const details = r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  throw new DomainError("VALIDATION_ERROR", 400, "The request is invalid.", details);
}

/** The signed-in caller's id (routes run verifyToken + requireAuth first). */
export function uid(req: Request): string {
  const id = req.user?.id;
  if (!id) throw new DomainError("UNAUTHORIZED", 401, "Please sign in.");
  return id;
}

export const notFound = (what = "Not found.") => new DomainError("NOT_FOUND", 404, what);
