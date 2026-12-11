// backend/src/modules/properties/propertyViews.ts — who may see what of a listing (T-033, R-H2, A-28).
//
// Public (anonymous or any other user): PUBLISHED listings only; the lister appears as
// { id, name, createdAt } — never email or phone (those are revealed one at a time through
// POST /api/properties/:id/contact-reveal, §16.8).
// Owner (the listing's lister) and listing admins (APPROVE_LISTINGS, or SUPER_ADMIN): every
// status and the lister's full contact, on the same read paths, when the request carries
// their token (permission checked against the database).
import type { Request } from "express";
import { Permission, Role } from "@prisma/client";
import { resolveEffectivePermissions } from "../../utils/rbac";

export const PUBLIC_LISTER_SELECT = { id: true, name: true, createdAt: true } as const;
export const FULL_LISTER_SELECT = { id: true, name: true, email: true, phone: true, createdAt: true } as const;

/** The signed-in caller set by optionalVerifyToken (DB-checked), if any. */
function caller(req: Request): { id: string; role: Role } | null {
  const u = req.user as { id?: unknown; role?: unknown } | undefined;
  return u && typeof u.id === "string" ? { id: u.id, role: u.role as Role } : null;
}

/** True when the caller may moderate listings (sees every status and contact details). */
export async function isListingAdmin(req: Request): Promise<boolean> {
  const c = caller(req);
  if (!c) return false;
  if (c.role === Role.SUPER_ADMIN) return true;
  const { permissions } = await resolveEffectivePermissions(c.id);
  return (permissions || []).includes(Permission.APPROVE_LISTINGS);
}

export async function canSeePrivate(req: Request, listerId: string): Promise<boolean> {
  const c = caller(req);
  if (!c) return false;
  return c.id === listerId || (await isListingAdmin(req));
}

/** Public lister fields only (drops email, phone and anything else). */
export function toPublicLister<T extends { id: string; name: string; createdAt?: Date }>(l: T | null | undefined) {
  return l ? { id: l.id, name: l.name, createdAt: l.createdAt } : l;
}

/** Ensures a listing object carries only the public lister fields. */
export function withPublicLister<P extends { lister?: { id: string; name: string; createdAt?: Date } | null }>(p: P): P {
  return p.lister === undefined ? p : { ...p, lister: toPublicLister(p.lister) };
}

