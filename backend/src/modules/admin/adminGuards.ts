// backend/src/modules/admin/adminGuards.ts — escalation guards for user administration (T-030, R-H1).
//
// Rule: only a SUPER_ADMIN (role read from the DATABASE, never from the token) may act on an
// ADMIN or SUPER_ADMIN account (impersonate, reset password, ban, change role, edit RBAC
// assignments) or give anyone the ADMIN or SUPER_ADMIN role (role change or account creation).
import { Role } from "@prisma/client";
import prisma from "../../utils/prisma";

export const PRIVILEGED_ROLES: readonly Role[] = [Role.ADMIN, Role.SUPER_ADMIN];

export function isPrivilegedRole(role: string | null | undefined): boolean {
  return PRIVILEGED_ROLES.includes(String(role ?? "").toUpperCase() as Role);
}

/** The actor's current role from the database (null if the account no longer exists). */
export async function actorDbRole(actorId: string | undefined | null): Promise<Role | null> {
  if (!actorId) return null;
  const u = await prisma.user.findUnique({ where: { id: actorId }, select: { role: true } });
  return u?.role ?? null;
}

export type GuardResult = { ok: true } | { ok: false; reason: "TARGET_PROTECTED" | "ROLE_PROTECTED"; message: string };

/** May `actorRole` act on an account whose role is `targetRole`? */
export function canActOnTarget(actorRole: Role | null, targetRole: Role | string | null | undefined): GuardResult {
  if (isPrivilegedRole(targetRole) && actorRole !== Role.SUPER_ADMIN) {
    return { ok: false, reason: "TARGET_PROTECTED", message: "Only a super admin can manage admin or super admin accounts" };
  }
  return { ok: true };
}

/** May `actorRole` give someone the role `newRole`? */
export function canAssignRole(actorRole: Role | null, newRole: Role | string | null | undefined): GuardResult {
  if (isPrivilegedRole(newRole) && actorRole !== Role.SUPER_ADMIN) {
    return { ok: false, reason: "ROLE_PROTECTED", message: "Only a super admin can assign admin or super admin roles" };
  }
  return { ok: true };
}
