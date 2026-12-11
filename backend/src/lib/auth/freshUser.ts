// backend/src/lib/auth/freshUser.ts — DB-fresh identity for every authenticated request (T-031, R-H9).
//
// The JWT only says WHO the caller is. Whether the account still exists, whether its tokens were
// revoked (tokenVersion), whether it is banned and which ROLE it has now always come from the
// database, read once per request (cached on req). A token without `tv` counts as version 0, so
// sessions issued before T-031 stay valid until something revokes them.
//  - verifyToken: exists + not revoked; req.user.role := DB role (ban not checked there; T-046).
//  - requireAuth / requireRole / requirePermission: additionally not banned.
import type { Request } from "express";
import type { Role } from "@prisma/client";
import prisma from "../../utils/prisma";

export type FreshUser = { id: string; role: Role; isBanned: boolean; tokenVersion: number; deactivatedAt: Date | null };

type Denied = { ok: false; status: 401 | 403; body: { error: string; code: string } };
export type FreshResult = { ok: true; user: FreshUser } | Denied;

declare global {
  namespace Express {
    interface Request {
      _claimsUser?: FreshResult;
    }
  }
}

const UNAUTHORIZED: Denied = { ok: false, status: 401, body: { error: "Unauthorized", code: "UNAUTHORIZED" } };
const REVOKED: Denied = { ok: false, status: 401, body: { error: "Your session has ended. Please sign in again.", code: "TOKEN_REVOKED" } };
const DEACTIVATED: Denied = {
  ok: false,
  status: 403,
  body: { error: "This account has been deactivated. Contact support to reactivate it.", code: "ACCOUNT_DEACTIVATED" },
};
const BANNED: Denied = {
  ok: false,
  status: 403,
  body: {
    error: "Your account is currently banned from accessing the site. Please use the Contact Us page if you believe this was a mistake.",
    code: "ACCOUNT_BANNED",
  },
};

/** Token version claim: missing or invalid → 0 (pre-T-031 tokens). */
export function tokenVersionOf(claims: unknown): number {
  const tv = (claims as { tv?: unknown } | null | undefined)?.tv;
  return typeof tv === "number" && Number.isInteger(tv) && tv >= 0 ? tv : 0;
}

/** Decoded token vs database: the account exists and the token is not revoked. Ban not evaluated. */
export async function resolveClaims(claims: unknown): Promise<FreshResult> {
  const id = (claims as { id?: unknown } | null | undefined)?.id;
  if (typeof id !== "string" || !id) return UNAUTHORIZED;
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, isBanned: true, tokenVersion: true, deactivatedAt: true },
  });
  if (!user) return UNAUTHORIZED;
  if (tokenVersionOf(claims) !== user.tokenVersion) return REVOKED;
  return { ok: true, user };
}

/** Full check for a decoded token: exists, not revoked, not banned (sockets, optional auth). */
export async function checkClaims(claims: unknown): Promise<FreshResult> {
  const r = await resolveClaims(claims);
  if (r.ok && r.user.isBanned) return BANNED;
  return r.ok && r.user.deactivatedAt ? DEACTIVATED : r;
}

/** Once per request: resolves the token's user and replaces req.user.role with the DB role. */
async function claimsUser(req: Request): Promise<FreshResult> {
  if (req._claimsUser) return req._claimsUser;
  const r = req.user ? await resolveClaims(req.user) : UNAUTHORIZED;
  if (r.ok && req.user) req.user = { ...req.user, role: r.user.role };
  req._claimsUser = r;
  return r;
}

/** For verifyToken: exists and not revoked. */
export async function loadClaimsUser(req: Request): Promise<FreshResult> {
  return claimsUser(req);
}

/** For requireAuth/requireRole/requirePermission: exists, not revoked, not banned. */
export async function loadFreshUser(req: Request): Promise<FreshResult> {
  const r = await claimsUser(req);
  if (r.ok && r.user.isBanned) return BANNED;
  return r.ok && r.user.deactivatedAt ? DEACTIVATED : r;
}

/** Prisma `data` fragment that revokes every token of a user (old tokens → 401 TOKEN_REVOKED). */
export const REVOKE_TOKENS = { tokenVersion: { increment: 1 } } as const;
