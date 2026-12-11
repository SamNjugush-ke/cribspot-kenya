// T-048 (R-M9): bounded pagination for list endpoints that return a plain array (shape kept, SC-9):
// the page comes from `page` and `limit`/`perPage`, and the total is sent in `X-Total-Count`.
import type { Request, Response } from "express";

export function pageOf(req: Request, opts: { def: number; max: number }) {
  const q = req.query as Record<string, unknown>;
  const page = Math.max(1, Math.floor(Number(q.page)) || 1);
  const raw = Math.floor(Number(q.limit ?? q.perPage));
  const take = Math.min(opts.max, Math.max(1, Number.isFinite(raw) && raw > 0 ? raw : opts.def));
  return { page, take, skip: (page - 1) * take };
}

export function setTotal(res: Response, total: number) {
  res.setHeader("X-Total-Count", String(total));
  res.setHeader("Access-Control-Expose-Headers", "X-Total-Count");
}
