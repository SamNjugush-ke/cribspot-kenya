// backend/src/middlewares/verifyToken.ts
import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { JWT_SECRET, type JwtPayload } from "../utils/jwt";
import { loadClaimsUser } from "../lib/auth/freshUser";

export const verifyToken = (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authorization header missing or malformed." });
  }

  const token = authHeader.slice("Bearer ".length).trim();

  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
  } catch {
    return res.status(401).json({ message: "Invalid or expired token." });
  }
  req.user = decoded;

  // T-031: the account must still exist and the token must not be revoked; req.user.role
  // becomes the database role. (Bans are checked by requireAuth.)
  loadClaimsUser(req)
    .then((fresh) => (fresh.ok ? next() : res.status(fresh.status).json(fresh.body)))
    .catch(next);
};
