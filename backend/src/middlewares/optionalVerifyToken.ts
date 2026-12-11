import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";
import jwt from "jsonwebtoken";
import prisma from "../utils/prisma";
import { checkClaims } from "../lib/auth/freshUser";

export const optionalVerifyToken = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    if (!token) return next();

    const decoded = jwt.verify(token, env.JWT_SECRET as string) as {
      id: string;
    };

    // A revoked token or a banned account counts as anonymous here (T-031).
    if (!(await checkClaims(decoded)).ok) return next();

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, role: true, name: true, email: true, phone: true },
    });

    (req as any).user = user || undefined;
    next();
  } catch {
    // swallow token errors for public routes
    return next();
  }
};
