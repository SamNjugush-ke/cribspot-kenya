import crypto from "crypto";
import { clearFailures, lockedMinutes, recordFailure, throttleKey } from "../modules/auth/loginThrottle";
import { logError } from "../lib/http/serverError";
import { Request, Response } from "express";
import { env } from "../config/env";
import bcrypt from "bcryptjs";
import prisma from "../utils/prisma";
import { generateToken } from "../utils/jwt";
import { REVOKE_TOKENS } from "../lib/auth/freshUser";
import { sendMail } from "../utils/mailer";
import { generateTokenPair, hashToken, minutesFromNow } from "../utils/tokens";
import { resetPasswordTemplate, verifyEmailTemplate } from "../utils/emailTemplates";
import { serverError } from "../lib/http/serverError";
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from "../lib/phone";

/** W6c: the shared Kenyan mobile standard (src/lib/phone.ts). */
const normalizeMsisdn = (input: string | undefined | null) => normaliseKenyanMsisdn(input ?? "");

function webUrl() {
  const value = (
    env.WEB_URL ||
    env.FRONTEND_URL ||
    "https://www.cribspot.co.ke"
  ).replace(/\/+$/, "");

  return value;
}

async function trySendMailOrNull(payload: { to: string; subject: string; html: string }) {
  try {
    await sendMail(payload);
    return { ok: true as const };
  } catch (e: any) {
    // Log once; do not fail the whole auth flow.
    // SMTP error texts can contain the recipient's address: log the name and code only (T-047).
    logError("[MAIL] send failed", e);
    return { ok: false as const };
  }
}

export const signup = async (req: Request, res: Response) => {
  try {
    const { name, email, password, role, phone } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      role?: string;
      phone?: string;
    };

    if (!name || !email || !password) {
      return res.status(400).json({ message: "name, email and password are required" });
    }

    // ✅ phone required for all accounts
    const normalizedPhone = normalizeMsisdn(phone);
    if (!normalizedPhone) {
      return res.status(400).json({
        message: `Phone is required. ${KENYAN_PHONE_HINT}`,
      });
    }

    const emailLower = String(email).trim().toLowerCase();

    // ✅ enforce unique email (one email per account)
    const existingUser = await prisma.user.findUnique({ where: { email: emailLower } });
    if (existingUser) {
      return res.status(400).json({ message: "Email already in use." });
    }

    // enforce unique phone (digits-only stored)
    const existingPhone = await prisma.user.findUnique({ where: { phone: normalizedPhone } });
    if (existingPhone) {
      return res.status(400).json({ message: "Phone number already in use." });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        name: String(name).trim(),
        email: emailLower,
        password: hashedPassword,
        role: role as any,
        phone: normalizedPhone,
        // ✅ new accounts must verify email (existing users remain verified via default=true)
        emailVerified: false,
        emailVerifiedAt: null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
      },
    });

    // ✅ Create verification token + store hash
    const { token, tokenHash } = generateTokenPair(32);
    const expiresAt = minutesFromNow(30);

    await prisma.emailVerificationToken.deleteMany({ where: { userId: user.id } });
    await prisma.emailVerificationToken.create({
      data: { userId: user.id, tokenHash, expiresAt },
    });

    const verifyUrl = `${webUrl()}/verify-email?token=${token}`;

    // ✅ IMPORTANT: do not fail signup if email sending fails
    const sent = await trySendMailOrNull({
      to: user.email,
      subject: "Confirm your email - CribSpot Kenya",
      html: verifyEmailTemplate({ name: user.name, verifyUrl }),
    });

    return res.status(201).json({
      message: sent.ok
        ? "Registration successful. Please check your email (including spam) to confirm your email address before logging in."
        : "Registration successful, but we couldn't send the verification email right now. Please use 'Resend email' on the signup page in a moment.",
      mailSent: sent.ok,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone },
    });
  } catch (err: any) {
    if (err?.code === "P2002") {
      const target = Array.isArray(err?.meta?.target) ? err.meta.target.join(",") : String(err?.meta?.target || "");
      if (target.includes("email")) return res.status(400).json({ message: "Email already in use." });
      if (target.includes("phone")) return res.status(400).json({ message: "Phone number already in use." });
      return res.status(400).json({ message: "Duplicate value." });
    }

    return serverError(res, "Signup failed", err);
  }
};

// A bcrypt hash of a random secret, computed once, compared against for unknown emails (T-053).
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= bcrypt.hash(crypto.randomBytes(16).toString("hex"), 10));

export const login = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };

    if (!email || !password) {
      return res.status(400).json({ message: "email and password are required" });
    }

    const emailLower = String(email).trim().toLowerCase();
    // T-053 (R-M5): a locked account key answers the same whatever the password (and whether
    // the account exists), so guessing cannot continue during the lock.
    const key = throttleKey(emailLower);
    const minutes = await lockedMinutes(key);
    if (minutes > 0) {
      return res.status(429).json({
        message: `Too many failed sign-in attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or reset your password.`,
        code: "ACCOUNT_LOCKED",
      });
    }

    const user = await prisma.user.findUnique({ where: { email: emailLower } });
    // The password is checked first (against a dummy hash for unknown emails, so timing is alike);
    // only then is the account's state (banned, unverified, deactivated) disclosed.
    const isMatch = await bcrypt.compare(password, user?.password ?? (await dummyHash()));
    if (!user || !isMatch) {
      await recordFailure(key);
      return res.status(401).json({ message: "Invalid credentials" });
    }
    await clearFailures(key);

    if (user.isBanned) {
      return res.status(403).json({
        message: "Your account is currently banned from accessing the site. If you believe this is an error, please use the Contact Us page to reach the admin team.",
        code: "ACCOUNT_BANNED",
      });
    }

    // ✅ Gate login on email verification (but don't lock out old accounts: default=true)
    if (!user.emailVerified) {
      return res.status(403).json({
        message: "Please confirm your email before logging in.",
        code: "EMAIL_NOT_VERIFIED",
      });
    }

    // D-39: a deactivated account cannot sign in.
    if (user.deactivatedAt) {
      return res.status(403).json({ message: "This account has been deactivated. Contact support to reactivate it.", code: "ACCOUNT_DEACTIVATED" });
    }

    const token = generateToken({ id: user.id, role: user.role, tv: user.tokenVersion });

    return res.status(200).json({
      message: "Login successful",
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone ?? null,
      },
    });
  } catch (err: any) {
    return serverError(res, "Login failed", err);
  }
};

export const verifyEmail = async (req: Request, res: Response) => {
  try {
    const token = String(req.query?.token || "").trim();
    if (!token) return res.status(400).json({ message: "Missing token" });

    const tokenHash = hashToken(token);
    const row = await prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
    if (!row) return res.status(400).json({ message: "Invalid or expired token" });
    if (row.expiresAt.getTime() < Date.now()) {
      await prisma.emailVerificationToken.delete({ where: { tokenHash } }).catch(() => null);
      return res.status(400).json({ message: "Invalid or expired token" });
    }

    await prisma.user.update({
      where: { id: row.userId },
      data: { emailVerified: true, emailVerifiedAt: new Date() },
    });

    await prisma.emailVerificationToken.delete({ where: { tokenHash } }).catch(() => null);

    return res.json({ ok: true, message: "Email confirmed" });
  } catch (err: any) {
    return serverError(res, "Failed to verify email", err);
  }
};

/**
 * T-032 (R-H3): forgot-password and resend-verification answer identically whether or not the
 * email belongs to an account, so they cannot be used to discover accounts. The email (if any)
 * is sent in the background; a send failure is logged, never revealed.
 */
const RESEND_GENERIC = {
  message: "If that email belongs to an account that still needs confirming, we've sent a new confirmation link. Please check your inbox (and spam).",
};
const FORGOT_GENERIC = {
  message: "If an account exists for that email, we've sent you an email with the next step. Please check your inbox (and spam).",
};

function sendInBackground(payload: { to: string; subject: string; html: string }) {
  void trySendMailOrNull(payload);
}

async function issueVerificationEmail(user: { id: string; email: string; name: string }) {
  const { token, tokenHash } = generateTokenPair(32);
  await prisma.emailVerificationToken.deleteMany({ where: { userId: user.id } });
  await prisma.emailVerificationToken.create({ data: { userId: user.id, tokenHash, expiresAt: minutesFromNow(30) } });
  sendInBackground({
    to: user.email,
    subject: "Confirm your email - CribSpot Kenya",
    html: verifyEmailTemplate({ name: user.name, verifyUrl: `${webUrl()}/verify-email?token=${token}` }),
  });
}

export const resendVerification = async (req: Request, res: Response) => {
  try {
    const { email } = req.body as { email?: string };
    const emailLower = String(email || "").trim().toLowerCase();
    if (!emailLower) return res.status(400).json({ message: "email is required" });

    const user = await prisma.user.findUnique({ where: { email: emailLower } });
    if (user && !user.emailVerified && !user.isBanned) await issueVerificationEmail(user);

    return res.json(RESEND_GENERIC);
  } catch {
    return res.status(500).json({ message: "Failed to resend verification email" });
  }
};

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const { email } = req.body as { email?: string };
    const emailLower = String(email || "").trim().toLowerCase();
    if (!emailLower) return res.status(400).json({ message: "email is required" });

    const user = await prisma.user.findUnique({ where: { email: emailLower } });
    if (user && !user.isBanned) {
      if (!user.emailVerified) {
        // Not confirmed yet: the next step is confirming the email, so that link is sent instead.
        await issueVerificationEmail(user);
      } else {
        const { token, tokenHash } = generateTokenPair(32);
        await prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
        await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt: minutesFromNow(30) } });
        sendInBackground({
          to: user.email,
          subject: "Reset your password - CribSpot Kenya",
          html: resetPasswordTemplate({ name: user.name, resetUrl: `${webUrl()}/reset-password?token=${token}` }),
        });
      }
    }

    return res.json(FORGOT_GENERIC);
  } catch {
    return res.status(500).json({ message: "Failed to start password reset" });
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token, password } = req.body as { token?: string; password?: string };
    if (!token || !password) return res.status(400).json({ message: "token and password are required" });

    const tokenHash = hashToken(String(token).trim());

    const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!row) return res.status(400).json({ message: "Invalid or expired token" });

    if (row.usedAt) return res.status(400).json({ message: "Token already used" });

    if (row.expiresAt.getTime() < Date.now()) {
      await prisma.passwordResetToken.delete({ where: { tokenHash } }).catch(() => null);
      return res.status(400).json({ message: "Invalid or expired token" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.user.update({
      where: { id: row.userId },
      data: { password: hashedPassword, ...REVOKE_TOKENS }, // T-031: a reset ends every session
    });

    await prisma.passwordResetToken.update({
      where: { tokenHash },
      data: { usedAt: new Date() },
    });

    return res.json({ ok: true, message: "Password updated successfully" });
  } catch (err: any) {
    return serverError(res, "Failed to reset password", err);
  }
};

export const getMe = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
      },
    });

    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({ user });
  } catch (err: any) {
    return serverError(res, "Failed to load profile", err);
  }
};