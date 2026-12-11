// src/middlewares/requireAuth.ts
// The account must exist, not be banned, and the token must not be revoked; req.user.role is
// replaced by the database role (T-031, src/lib/auth/freshUser.ts).
import type { Request, Response, NextFunction } from "express";
import { loadFreshUser } from "../lib/auth/freshUser";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const fresh = await loadFreshUser(req);
  if (!fresh.ok) return res.status(fresh.status).json(fresh.body);
  next();
}
