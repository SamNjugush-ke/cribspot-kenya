// backend/src/utils/jwt.ts
import jwt, { type Secret, type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";

export type JwtPayload = {
  id: string;
  role: string;
  email?: string;
  impersonated?: boolean;
  impersonatorId?: string;
  impersonatedUserId?: string;
};

// Validated by src/config/env.ts (required, at least 32 characters); there is no fallback (T-010).
export const JWT_SECRET: Secret = env.JWT_SECRET;

export function generateToken(payload: JwtPayload | Record<string, any>): string {
  const opts: SignOptions = {
    expiresIn: (env.JWT_EXPIRES_IN || "7d") as SignOptions["expiresIn"],
  };

  return jwt.sign(payload as object, JWT_SECRET, opts);
}

export function verifyJwt(token: string) {
  return jwt.verify(token, JWT_SECRET);
}