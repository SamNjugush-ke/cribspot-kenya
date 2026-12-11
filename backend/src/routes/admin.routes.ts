// backend/src/routes/admin.routes.ts
import { adminCouponRoutes } from "../modules/coupons/coupon.routes";
import express from "express";
import { env } from "../config/env";
import multer from "multer";
import jwt from "jsonwebtoken";
import prisma from "../utils/prisma";
import * as bcrypt from "bcryptjs";

import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { requirePermission } from "../middlewares/requirePermission";
import { adminDeleteProperty, adminPatchProperty, adminRemovePropertyImage, adminUploadPropertyImage } from "../controllers/admin.properties.controller";

import {
  getAllUsers,
  updateUserRole,
  toggleBanUser,
} from "../controllers/admin.controller";

import type { AuthedRequest } from "../types/auth";
import adminSubscriptionsRouter from "./admin.subscriptions.routes";
import adminExportsRouter from "./admin.exports.routes";
import { auditLog } from "../utils/audit";
import adminRbacRouter from "./admin.rbac.routes";
import { Prisma, Role } from "@prisma/client";
import { actorDbRole, canActOnTarget, canAssignRole } from "../modules/admin/adminGuards";
import { REVOKE_TOKENS } from "../lib/auth/freshUser";
import { PASSWORD_MIN } from "../modules/auth/auth.schemas";
import { logError } from "../lib/http/serverError";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// All admin routes require auth (then permissions per-route)
router.use(verifyToken, requireAuth);


//Admin RBAC
router.use("/rbac", adminRbacRouter);


// Admin subscriptions router
router.use("/subscriptions", adminSubscriptionsRouter);
router.use("/coupons", adminCouponRoutes); // §16.7 (T-057)

// Admin exports
router.use("/exports", adminExportsRouter);

// ...
router.patch(
  "/properties/:id",
  requirePermission("APPROVE_LISTINGS"),
  adminPatchProperty
);
router.delete(
  "/properties/:id",
  requirePermission("APPROVE_LISTINGS"),
  adminDeleteProperty
);
router.post(
  "/properties/:id/images",
  requirePermission("APPROVE_LISTINGS"),
  upload.single("file"),
  adminUploadPropertyImage
);
router.delete(
  "/properties/:id/images/:imageId",
  requirePermission("APPROVE_LISTINGS"),
  adminRemovePropertyImage
);



/**
 * ====================
 * Impersonation
 * ====================
 */

// Impersonate user (permission-gated)
router.post(
  "/users/:id/impersonate",
  requirePermission("IMPERSONATE_USER"),
  async (req, res) => {
    try {
      const authedReq = req as AuthedRequest;

      const { id } = authedReq.params;
      const target = await prisma.user.findUnique({
        where: { id },
        select: { id: true, email: true, role: true, name: true, tokenVersion: true },
      });
      if (!target) return res.status(404).json({ error: "User not found" });

      // T-030: only a super admin (DB role) may impersonate an admin or super admin.
      const guard = canActOnTarget(await actorDbRole(authedReq.user.id), target.role);
      if (!guard.ok) return res.status(403).json({ error: guard.message });

      const token = jwt.sign(
        {
          sub: target.id,
          id: target.id,
          email: target.email,
          role: target.role,
          impersonated: true,
          impersonatedUserId: target.id,
          impersonatorId: authedReq.user.id,
          tv: target.tokenVersion,
        },
        env.JWT_SECRET as string,
        { expiresIn: "30m" }
      );

      // AUDIT (A): impersonation started
      await auditLog(req, {
        action: "IMPERSONATION_STARTED",
        targetType: "USER",
        targetId: target.id,
        metadata: {
          targetEmail: target.email,
          targetName: target.name,
        },
      });

      return res.json({ token });
    } catch (err) {
      logError("Impersonation error", err);
      return res.status(500).json({ error: "Failed to impersonate user" });
    }
  }
);

// Return from impersonation
router.post("/users/impersonate/return", async (req, res) => {
  try {
    const impersonatorId = (req.user as any).impersonatorId;
    if (!impersonatorId) return res.status(400).json({ error: "Not impersonating" });

    const admin = await prisma.user.findUnique({
      where: { id: impersonatorId },
      select: { id: true, email: true, role: true, name: true, tokenVersion: true },
    });
    if (!admin) return res.status(404).json({ error: "Admin not found" });

    // AUDIT (A): impersonation ended
    // targetId here is the impersonated user's id (current token's id)
    await auditLog(req, {
      action: "IMPERSONATION_ENDED",
      targetType: "USER",
      targetId: (req.user as any).id,
      metadata: {
        impersonatorId,
        impersonatorEmail: admin.email,
      },
    });

    const token = jwt.sign(
      { id: admin.id, email: admin.email, role: admin.role, tv: admin.tokenVersion },
      env.JWT_SECRET as string,
      { expiresIn: "2h" }
    );

    return res.json({ token });
  } catch (err) {
    logError("Return impersonation error", err);
    return res.status(500).json({ error: "Failed to return to admin" });
  }
});

/**
 * ====================
 * Users
 * ====================
 */

// Create new user
router.post("/users", requirePermission("MANAGE_USERS"), async (req, res) => {
  try {
    const { name, email, role, password } = req.body;
    // T-030: the role comes from the body, so it must be valid and assignable by this actor.
    if (role !== undefined && !Object.values(Role).includes(String(role) as Role)) {
      return res.status(400).json({ error: "Invalid role" });
    }
    if (typeof password !== "string" || password.length < PASSWORD_MIN) {
      return res.status(400).json({ error: `Password must be at least ${PASSWORD_MIN} characters` }); // D-38
    }
    const guard = canAssignRole(await actorDbRole(req.user?.id), role ?? null);
    if (!guard.ok) return res.status(403).json({ error: guard.message });
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(400).json({ error: "Email already exists" });

    const hashed = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { name, email, role, password: hashed, isBanned: false },
      select: { id: true, name: true, email: true, role: true, isBanned: true, createdAt: true },
    });

    await auditLog(req, { action: "ADMIN_USER_CREATED", targetType: "USER", targetId: user.id, metadata: { role: user.role } });

    return res.json(user);
  } catch (err) {
    logError("Create user error", err);
    return res.status(500).json({ error: "Failed to create user" });
  }
});

router.get("/users", requirePermission("MANAGE_USERS"), getAllUsers);
router.patch("/users/:id/role", requirePermission("MANAGE_USERS"), updateUserRole);
router.patch("/users/:id/ban", requirePermission("MANAGE_USERS"), toggleBanUser);

// D-39: reactivate a self-deactivated account (escalation-guarded, audited). Listings stay unpublished.
router.patch("/users/:id/reactivate", requirePermission("MANAGE_USERS"), async (req, res) => {
  try {
    const target = await prisma.user.findUnique({ where: { id: req.params.id }, select: { role: true, deactivatedAt: true } });
    if (!target) return res.status(404).json({ message: "User not found" });
    const guard = canActOnTarget(await actorDbRole(req.user?.id), target.role);
    if (!guard.ok) return res.status(403).json({ message: guard.message });
    if (!target.deactivatedAt) return res.status(400).json({ message: "This account is not deactivated." });
    await prisma.user.update({ where: { id: req.params.id }, data: { deactivatedAt: null } });
    await auditLog(req, { action: "USER_REACTIVATED", targetType: "USER", targetId: req.params.id });
    return res.json({ message: "Account reactivated." });
  } catch {
    return res.status(500).json({ message: "Failed to reactivate the account" });
  }
});

/**
 * ====================
 * Settings
 * ====================
 */
router.get("/settings", requirePermission("MANAGE_SETTINGS"), async (req, res) => {
  try {
    let settings = await prisma.systemSetting.findFirst();
    if (!settings) {
      settings = await prisma.systemSetting.create({
        data: {
          brandName: "CribSpot Kenya",
          supportEmail: "support@cribspot.co.ke",
          // config default handled by schema default("{}")
        },
      });
    }
    return res.json(settings);
  } catch (err) {
    logError("admin.routes failed", err);
    return res.status(500).json({ error: "Failed to fetch settings" });
  }
});

// PUT /api/admin/settings  (DROP-IN replacement handler)
// - merges config safely (server-side) instead of replacing the whole JSON
// - still audits before/after
router.put("/settings", requirePermission("MANAGE_SETTINGS"), async (req, res) => {
  try {
    const { brandName, supportEmail, config } = req.body as {
      brandName?: string;
      supportEmail?: string;
      config?: any; // Prisma JsonValue (object expected)
    };

    // Load current settings (may be null on first run)
    const before = await prisma.systemSetting.findFirst();

    // Normalize existing config to an object
    const prevConfig =
      before && before.config && typeof before.config === "object" && !Array.isArray(before.config)
        ? (before.config as Record<string, any>)
        : {};

    // Normalize incoming config to an object (or undefined)
    const incomingConfig =
      config !== undefined
        ? (typeof config === "object" && config !== null && !Array.isArray(config)
            ? (config as Record<string, any>)
            : null)
        : undefined;

    if (incomingConfig === null) {
      return res.status(400).json({ error: "config must be a JSON object (not null/array)" });
    }

    // Merge configs if provided; otherwise keep existing
    const mergedConfig: Record<string, unknown> =
      incomingConfig !== undefined
        ? {
            ...prevConfig,
            ...incomingConfig,
          }
        : prevConfig;
    // W5b (SC-21): the rules and limits are edited only on their own validated, audited page
    // (/api/admin/platform-rules); this generic save never changes them.
    if (incomingConfig !== undefined) {
      for (const k of ["listings", "coupons", "payments"]) {
        if (k in prevConfig) mergedConfig[k] = prevConfig[k];
        else delete mergedConfig[k];
      }
      const prevBnb = (prevConfig.bnb ?? {}) as Record<string, unknown>;
      const bnb = { ...((mergedConfig.bnb ?? {}) as Record<string, unknown>) };
      for (const k of ["timing", "policies"]) {
        if (k in prevBnb) bnb[k] = prevBnb[k];
        else delete bnb[k];
      }
      if (mergedConfig.bnb !== undefined || Object.keys(prevBnb).length) mergedConfig.bnb = bnb;
    }

    // Build update/create data
    const data: any = {
      ...(brandName !== undefined ? { brandName } : {}),
      ...(supportEmail !== undefined ? { supportEmail } : {}),
      ...(config !== undefined ? { config: mergedConfig } : {}),
    };

    let settings = before;

    if (!settings) {
      // Create: keep defaults if not provided
      settings = await prisma.systemSetting.create({
        data: {
          brandName: brandName ?? "CribSpot Kenya",
          supportEmail: supportEmail ?? "support@cribspot.co.ke",
          config: (incomingConfig !== undefined ? mergedConfig : {}) as Prisma.InputJsonValue,
        },
      });
    } else {
      settings = await prisma.systemSetting.update({
        where: { id: settings.id },
        data,
      });
    }

    // AUDIT: settings updated (before/after)
    await auditLog(req, {
      action: "SETTINGS_UPDATED",
      targetType: "SYSTEM_SETTING",
      targetId: settings.id,
      metadata: {
        before,
        after: settings,
        merge: {
          configMerged: config !== undefined,
          incomingConfigKeys:
            incomingConfig !== undefined ? Object.keys(incomingConfig) : [],
        },
      },
    });

    return res.json(settings);
  } catch (err) {
    logError("admin.routes failed", err);
    return res.status(500).json({ error: "Failed to update settings" });
  }
});


router.patch(
  "/users/:id/password",
  requirePermission("MANAGE_USERS"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { newPassword, reason } = req.body || {};
      if (!newPassword || String(newPassword).length < PASSWORD_MIN) {
        return res.status(400).json({ message: `newPassword must be at least ${PASSWORD_MIN} characters` }); // D-38
      }

      const target = await prisma.user.findUnique({ where: { id }, select: { role: true } });
      if (!target) return res.status(404).json({ message: "User not found" });
      // T-030: only a super admin (DB role) may reset an admin's or super admin's password.
      const guard = canActOnTarget(await actorDbRole(req.user?.id), target.role);
      if (!guard.ok) return res.status(403).json({ message: guard.message });

      const hashed = await bcrypt.hash(String(newPassword), 10);
      await prisma.user.update({ where: { id }, data: { password: hashed, ...REVOKE_TOKENS } }); // T-031

      await auditLog(req, {
        action: "ADMIN_PASSWORD_RESET",
        targetType: "USER",
        targetId: id,
        metadata: { reason: reason || null },
      });

      return res.json({ ok: true });
    } catch (err) {
      logError("admin.routes failed", err);
      return res.status(500).json({ message: "Failed to reset password" });
    }
  }
);

// User search (for Broadcast user picker)
router.get(
  "/users/search",
  requirePermission("SEND_ANNOUNCEMENTS"),
  async (req, res) => {
    try {
      const q = String(req.query.q || "").trim();
      if (!q) return res.json({ items: [] });

      const items = await prisma.user.findMany({
        where: {
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { name: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, email: true, name: true, role: true },
        take: 25,
      });

      return res.json({ items });
    } catch (err) {
      logError("admin.routes failed", err);
      return res.status(500).json({ message: "User search failed" });
    }
  }
);

export default router;
