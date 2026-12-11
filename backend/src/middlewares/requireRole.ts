import { Request, Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { loadFreshUser } from "../lib/auth/freshUser";

/** Role check on the DATABASE role (T-031): a demotion takes effect on the next request. */
export const requireRole = (roles: Role | Role[]) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const fresh = await loadFreshUser(req);
    if (!fresh.ok) return res.status(fresh.status).json(fresh.body);

    const allowedRoles = Array.isArray(roles) ? roles : [roles];
    if (!allowedRoles.includes(fresh.user.role)) {
      return res.status(403).json({ message: "Forbidden – Insufficient role" });
    }

    next();
  };
};
