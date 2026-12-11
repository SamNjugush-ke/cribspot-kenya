// backend/src/lib/http/remainingContracts.ts — strict request validation of the routes documented in
// modules/docs/remaining.docs.ts (T-039f, R-H10). One source: the same Zod schemas produce the
// OpenAPI document and validate the requests.
//
// For each request the most specific documented operation (most literal path segments) is chosen,
// exactly as Express resolves `/api/blogs/latest` before `/api/blogs/:id`. Then:
//   - every path parameter must be 1–200 characters;
//   - the documented query and JSON body are validated as *partial* objects (types and limits; the
//     handler keeps checking which fields are required, so its messages stay as they were) and
//     replace req.query / req.body, so unknown keys never reach the handler;
//   - a rejection is 400 { [errKey]: "<first problem>", code: "VALIDATION_ERROR", details }.
// Multipart bodies are validated by their routes (multer, content checks). Operations already
// validated by their own route middleware are skipped. A signed-out request to a secured route is
// left to the router, so it still gets its 401 first.
import type { NextFunction, Request, Response } from "express";
import { z, type ZodType } from "zod";
import { REMAINING_OPS } from "../../modules/docs/remaining.docs";
import { legacyValidate } from "./legacyValidate";

type Op = (typeof REMAINING_OPS)[number];
type Compiled = { op: Op; method: string; re: RegExp; params: string[]; literals: number; run: ReturnType<typeof legacyValidate> };

const asPartial = (s: ZodType | undefined): ZodType | undefined => (s && s instanceof z.ZodObject ? s.partial() : s);

function compile(op: Op): Compiled {
  const params: string[] = [];
  const segments = op.p.split("/").filter(Boolean);
  const pattern = segments
    .map((seg) => {
      const m = seg.match(/^\{([A-Za-z0-9_]+)\}$/);
      if (m) {
        params.push(m[1]);
        return "([^/]+)";
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return {
    op,
    method: op.m.toUpperCase(),
    re: new RegExp(`^/${pattern}/?$`),
    params,
    literals: segments.length - params.length,
    run: legacyValidate({ query: asPartial(op.query), body: op.multipart ? undefined : asPartial(op.body) }, { key: op.errKey ?? "message" }),
  };
}

const COMPILED = REMAINING_OPS.filter((op) => !op.validatedInRoute).map(compile);

/** The documented operation a request resolves to (exported for tests). */
export function contractFor(method: string, path: string) {
  let best: { c: Compiled; values: string[] } | null = null;
  for (const c of COMPILED) {
    if (c.method !== method.toUpperCase()) continue;
    const m = c.re.exec(path);
    if (!m) continue;
    if (!best || c.literals > best.c.literals) best = { c, values: m.slice(1) };
  }
  return best;
}

const PARAM = z.string().min(1).max(200);

export function remainingContracts(req: Request, res: Response, next: NextFunction) {
  const hit = contractFor(req.method, req.path);
  if (!hit) return next();
  const { c, values } = hit;
  const secured = c.op.auth !== "public" && c.op.auth !== "optional";
  if (secured && !req.headers.authorization) return next();

  const key = c.op.errKey ?? "message";
  for (let i = 0; i < values.length; i++) {
    let v: string;
    try {
      v = decodeURIComponent(values[i]);
    } catch {
      v = values[i];
    }
    if (!PARAM.safeParse(v).success) {
      const message = `${c.params[i]}: must be 1 to 200 characters`;
      return res.status(400).json({ [key]: message, code: "VALIDATION_ERROR", details: [{ location: "params", path: c.params[i], message }] });
    }
  }
  return c.run(req, res, next);
}
