// src/middlewares/rateLimit.ts — request rate limits (T-036, R-H6).
// Keys are `req.ip` (express-rate-limit's default, IPv6-subnet aware). `req.ip` is correct only
// because createApp() sets `trust proxy` (1 hop in production behind nginx; loopback hops locally),
// so a client cannot pick its own key with a forged X-Forwarded-For header.
import rateLimit, { type Options } from "express-rate-limit";
import type { Request, Response } from "express";

const TOO_MANY = { message: "Too many attempts. Please wait a few minutes and try again.", code: "RATE_LIMITED" };

const common: Partial<Options> = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
  // Existing endpoints keep their `{ message, code }` error shape.
  handler: (_req: Request, res: Response) => res.status(429).json(TOO_MANY),
};

/** POST /api/auth/login: 20 failed attempts per 15 minutes per IP (successful sign-ins are not counted). */
export const loginLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
});

/** Signup, forgot-password, reset-password, resend-verification: 10 requests per 15 minutes per IP. */
export const accountLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  limit: 10,
});

/** Writes under /api/properties and /api/payments: 30 per minute per IP. Reads and Daraja callbacks are not limited. */
export const writeLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 30,
  skip: (req: Request) =>
    ["GET", "HEAD", "OPTIONS"].includes(req.method) ||
    // Safaricom's callbacks must always get through (they are token- and STK-Query-checked, T-021).
    /^\/(mpesa\/callback|lnm-callback)(\/|$)/.test(req.path),
});
