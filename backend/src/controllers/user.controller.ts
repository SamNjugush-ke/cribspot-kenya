import { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { generateToken } from "../utils/jwt";
import { REVOKE_TOKENS } from "../lib/auth/freshUser";
import { unpublishInTx } from "../modules/allowances/allowance.service";
import { auditLog } from "../utils/audit";
import prisma from "../utils/prisma";
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from "../lib/phone";

/**
 * PATCH /api/users/:id
 * Update own profile (name, phone).
 * Only the user themselves can update.
 */
export const updateMyProfile = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    const { id } = req.params;
    if (!userId || userId !== id) {
      return res.status(403).json({ message: "Not authorized" });
    }

    const { name, phone } = req.body as { name?: string; phone?: string };

    // T-042: validated like signup — a non-empty name, a Kenyan mobile stored as 2547XXXXXXXX.
    const nextName = name !== undefined ? String(name).trim() : undefined;
    if (nextName !== undefined && (!nextName || nextName.length > 120)) {
      return res.status(400).json({ message: "Please enter your full name (up to 120 characters)." });
    }
    const nextPhone = phone !== undefined ? normalizeMsisdn(phone) : undefined;
    if (phone !== undefined && !nextPhone) {
      return res.status(400).json({ message: KENYAN_PHONE_HINT });
    }

    const updated = await prisma.user.update({
      where: { id },
      data: {
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(nextPhone ? { phone: nextPhone } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
      },
    });

    res.json({ user: updated });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(400).json({ message: "That phone number is already used by another account." });
    }
    res.status(500).json({ message: "Failed to update profile" });
  }
};

const normalizeMsisdn = (input: unknown) => normaliseKenyanMsisdn(input); // W6c: src/lib/phone.ts

/**
 * POST /api/users/me/password { currentPassword, newPassword }  (T-042)
 * Ends every other session (T-031) and returns a fresh token for this one.
 */
export const changeMyPassword = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return res.status(400).json({ message: "Your current password is not correct." });
    }
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { password: await bcrypt.hash(newPassword, 10), ...REVOKE_TOKENS },
      select: { id: true, role: true, tokenVersion: true },
    });
    return res.json({ message: "Password changed.", token: generateToken({ id: updated.id, role: updated.role, tv: updated.tokenVersion }) });
  } catch {
    return res.status(500).json({ message: "Failed to change password" });
  }
};

/**
 * POST /api/users/me/deactivate { password }  (T-042, D-39 → A-43)
 * Unpublishes the user's listings (allowances released, not returned), blocks sign-in and ends
 * every session. An admin can reactivate the account; listings stay unpublished until republished.
 */
export const deactivateMe = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { password } = req.body as { password: string };
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ message: "Your password is not correct." });
    }
    const published = await prisma.property.findMany({ where: { listerId: userId, status: "PUBLISHED" }, select: { id: true } });
    await prisma.$transaction(async (tx) => {
      for (const p of published) await unpublishInTx(tx, userId, p.id, "UNPUBLISHED");
      await tx.user.update({ where: { id: userId }, data: { deactivatedAt: new Date(), ...REVOKE_TOKENS } });
    });
    await auditLog(req, { action: "USER_DEACTIVATED_SELF", targetType: "USER", targetId: userId, metadata: { unpublished: published.length } });
    return res.json({ message: "Your account has been deactivated.", unpublished: published.length });
  } catch {
    return res.status(500).json({ message: "Failed to deactivate the account" });
  }
};
