//src/routes/auth.routes.ts
import express, { Request, Response, NextFunction } from "express";
import { accountLimiter, loginLimiter } from "../middlewares/rateLimit";
import { Permission, Role } from "@prisma/client";
import { resolveEffectivePermissions } from "../utils/rbac";
import {
  signup,
  login,
  getMe,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
} from "../controllers/auth.controller";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { validate } from "../middlewares/validate";
import {
  EmailOnlyBodySchema,
  LoginBodySchema,
  ResetPasswordBodySchema,
  resetErrorMessage,
  SignupBodySchema,
  signupErrorMessage,
  VerifyEmailQuerySchema,
} from "../modules/auth/auth.schemas";

const router = express.Router();

/**
 * Enforce signup role: only RENTER or LISTER (default RENTER).
 * Any other incoming value (ADMIN, SUPER_ADMIN, EDITOR, AGENT, etc.) is ignored.
 * This is defense-in-depth even if the frontend is already restricted.
 */
function sanitizeSignupRole(req: Request, _res: Response, next: NextFunction) {
  const incoming = String(req.body?.role || "").trim().toUpperCase();
  const allowed = new Set(["RENTER", "LISTER"]);
  req.body.role = allowed.has(incoming) ? incoming : "RENTER";
  next();
}

// Signup/login/me
// Contract-validated (T-039a, D-38); rejected bodies keep the historical `{ message }` shape.
router.post(
  "/signup",
  accountLimiter,
  sanitizeSignupRole,
  validate({ body: SignupBodySchema }, { onError: (req, res) => res.status(400).json({ message: signupErrorMessage(req.body) }) }),
  signup
);
// Contract-validated (T-012); an invalid body keeps the historical 400 body.
router.post(
  "/login",
  loginLimiter,
  validate({ body: LoginBodySchema }, {
    onError: (_req, res) => res.status(400).json({ message: "email and password are required" }),
  }),
  login
);
router.get("/me", verifyToken, requireAuth, getMe);

// The caller's own effective permissions (R-L17: the web app no longer calls the admin-only endpoint).
router.get("/me/permissions", verifyToken, requireAuth, async (req: Request, res: Response) => {
  const role = req.user!.role as Role;
  if (role === Role.SUPER_ADMIN) return res.json({ role, all: true, permissions: Object.values(Permission) });
  const { permissions } = await resolveEffectivePermissions(req.user!.id);
  return res.json({ role, all: false, permissions: [...new Set(permissions || [])].sort() });
});

// Email verification
router.get("/verify-email", validate({ query: VerifyEmailQuerySchema }, { onError: (_req, res) => res.status(400).json({ message: "Missing token" }) }), verifyEmail);
router.post("/resend-verification", accountLimiter, validate({ body: EmailOnlyBodySchema }, { onError: (_req, res) => res.status(400).json({ message: "email is required" }) }), resendVerification);

// Password reset
router.post("/forgot-password", accountLimiter, validate({ body: EmailOnlyBodySchema }, { onError: (_req, res) => res.status(400).json({ message: "email is required" }) }), forgotPassword);
router.post("/reset-password", accountLimiter, validate({ body: ResetPasswordBodySchema }, { onError: (req, res) => res.status(400).json({ message: resetErrorMessage(req.body) }) }), resetPassword);

export default router;