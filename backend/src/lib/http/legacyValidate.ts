// backend/src/lib/http/legacyValidate.ts — Zod validation for existing endpoints (T-039c/d/e, R-H10).
// Like middlewares/validate.ts, but (1) the parsed data replaces req.body/req.query, so unknown
// keys are stripped and values coerced before controllers see them, and (2) a rejection keeps the
// endpoint's historical error key (`message` or `error`) so existing screens still show it (SC-9):
//   400 { [key]: "<first problem>", code: "VALIDATION_ERROR", details: [{ location, path, message }] }
import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

export type LegacySchemas = { body?: ZodType; query?: ZodType; params?: ZodType };

/**
 * `message`: one fixed text for any problem (email-only bodies). `plain`: the first problem's own message,
 * without the field prefix (for schemas whose messages are written for end users).
 */
export function legacyValidate(schemas: LegacySchemas, opts: { key?: "message" | "error"; message?: string; plain?: boolean } = {}) {
  const key = opts.key ?? "message";
  return (req: Request, res: Response, next: NextFunction) => {
    const details: { location: string; path: string; message: string }[] = [];
    const parsed: Partial<Record<"body" | "query" | "params", unknown>> = {};
    for (const location of ["params", "query", "body"] as const) {
      const schema = schemas[location];
      if (!schema) continue;
      const r = schema.safeParse(req[location] ?? {});
      if (r.success) parsed[location] = r.data;
      else for (const i of r.error.issues) details.push({ location, path: i.path.join("."), message: i.message });
    }
    if (details.length) {
      const first = details[0];
      const text = opts.message ?? (opts.plain ? first.message : `${first.path || first.location}: ${first.message}`);
      return res.status(400).json({ [key]: text, code: "VALIDATION_ERROR", details });
    }
    if (parsed.body !== undefined) req.body = parsed.body;
    // Express 4: req.query is a getter-backed object; replace its keys in place.
    if (parsed.query !== undefined) {
      const q = req.query as Record<string, unknown>;
      for (const k of Object.keys(q)) delete q[k];
      Object.assign(q, parsed.query);
    }
    next();
  };
}
