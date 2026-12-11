// src/controllers/admin.controller.ts
import { Request, Response } from "express";
import prisma from "../utils/prisma";
import { Role } from "@prisma/client";
import { actorDbRole, canActOnTarget, canAssignRole } from "../modules/admin/adminGuards";
import { auditLog } from "../utils/audit";
import { REVOKE_TOKENS } from "../lib/auth/freshUser";
import { serverError } from "../lib/http/serverError";
import { pageOf, setTotal } from "../lib/http/paging";

const ADMIN_MANAGEABLE_ROLES: Role[] = [
  Role.LISTER,
  Role.RENTER,
  Role.AGENT,
  Role.EDITOR,
];

function isValidRole(value: string): value is Role {
  return Object.values(Role).includes(value as Role);
}

// List users visible to the current actor
export const getAllUsers = async (req: Request, res: Response) => {
  try {
    // T-030: only a super admin (DB role) sees admin and super admin accounts.
    const role = await actorDbRole(req.user?.id);

    const where =
      role !== Role.SUPER_ADMIN
        ? { role: { in: ADMIN_MANAGEABLE_ROLES } }
        : undefined;

    // T-048: bounded; the admin screens filter client-side, so the default page holds 1,000 users.
    const { take, skip } = pageOf(req, { def: 1000, max: 1000 });
    const [users, total] = await Promise.all([prisma.user.findMany({
      where,
      take,
      skip,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        isBanned: true,
        deactivatedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }), prisma.user.count({ where })]);

    setTotal(res, total);
    res.json(users);
  } catch (err) {
    serverError(res, "Failed to fetch users", err);
  }
};

// Change user role
export const updateUserRole = async (req: Request, res: Response) => {
  const { id } = req.params;
  const nextRoleRaw = String(req.body?.role || req.body?.newRole || "").toUpperCase();

  try {
    if (!nextRoleRaw) {
      return res.status(400).json({ message: "role is required" });
    }

    if (!isValidRole(nextRoleRaw)) {
      return res.status(400).json({ message: "Invalid role provided" });
    }

    const nextRole: Role = nextRoleRaw;

    const target = await prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    });

    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    // T-030: guards use the actor's DB role, never the token's.
    const actor = await actorDbRole(req.user?.id);
    const onTarget = canActOnTarget(actor, target.role);
    if (!onTarget.ok) return res.status(403).json({ message: onTarget.message });
    const assign = canAssignRole(actor, nextRole);
    if (!assign.ok) return res.status(403).json({ message: assign.message });

    const updated = await prisma.user.update({
      where: { id },
      // T-031: a role change ends the user's sessions (they sign in again with the new role).
      data: target.role !== nextRole ? { role: nextRole, ...REVOKE_TOKENS } : { role: nextRole },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isBanned: true,
        createdAt: true,
      },
    });

    if (target.role !== nextRole) {
      await auditLog(req, { action: "USER_ROLE_CHANGED", targetType: "USER", targetId: id, metadata: { from: target.role, to: nextRole } });
    }

    res.json(updated);
  } catch (err) {
    serverError(res, "Failed to update role", err);
  }
};

// Ban or unban user
export const toggleBanUser = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { isBanned } = req.body;

  try {
    const target = await prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    });

    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    // T-030: only a super admin (DB role) may ban or unban an admin or super admin.
    const guard = canActOnTarget(await actorDbRole(req.user?.id), target.role);
    if (!guard.ok) return res.status(403).json({ message: guard.message });

    await prisma.user.update({
      where: { id },
      data: isBanned ? { isBanned: true, ...REVOKE_TOKENS } : { isBanned: false }, // T-031
    });

    await auditLog(req, { action: isBanned ? "USER_BANNED" : "USER_UNBANNED", targetType: "USER", targetId: id, metadata: { role: target.role } });

    res.json({
      message: `User ${isBanned ? "banned" : "unbanned"} successfully.`,
    });
  } catch (err) {
    serverError(res, "Failed to update user ban status", err);
  }
};