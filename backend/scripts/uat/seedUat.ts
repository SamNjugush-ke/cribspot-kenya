// UAT accounts (T-015, A-42): one clearly fake account per role on the reserved
// domain uat.cribspot.test, for the Brain's end-to-end UAT. Credentials are written
// ONLY to a gitignored local file and are never printed.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import type { PrismaClient, Role } from "@prisma/client";
import { normaliseKenyanMsisdn } from "../../src/lib/phone";

export const UAT_ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "EDITOR", "AGENT", "LISTER", "RENTER"];
export const UAT_DOMAIN = "uat.cribspot.test";

export type UatCredential = { role: Role; email: string; password: string };
export type UatResult = { created: string[]; unchanged: string[]; reset: string[]; phones: { set: number; kept: number; taken: number } };

/** W6c: seeds write phones only in the one standard (src/lib/phone.ts); a non-standard constant fails loudly. */
export function standardSeedPhone(raw: string): string {
  const n = normaliseKenyanMsisdn(raw);
  if (!n) throw new Error(`seed phone is not a Kenyan mobile: ${raw}`);
  return n;
}
/** W6-0: every UAT account has a clearly fake test phone (2547000009xx); existing values are kept. */
export const UAT_PHONES: Record<Role, string> = {
  SUPER_ADMIN: "254700000990",
  ADMIN: "254700000991",
  EDITOR: "254700000992",
  AGENT: "254700000993",
  LISTER: "254700000998",
  RENTER: "254700000999",
};

export function uatEmail(role: Role): string {
  return `uat-${role.toLowerCase().replace(/_/g, "-")}@${UAT_DOMAIN}`;
}

/** Fail-closed: never runs against production. */
export function assertNotProduction(nodeEnv: string | undefined): void {
  if ((nodeEnv ?? "").trim().toLowerCase() === "production") {
    throw new Error("[uat] refusing to run with NODE_ENV=production");
  }
}

function readCredentials(file: string): UatCredential[] {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")) as UatCredential[];
}

/**
 * Idempotent: existing UAT accounts whose password is in the credentials file are left
 * unchanged; missing accounts are created; an existing account without a stored password
 * gets a new one (so the file always holds working credentials).
 */
export async function seedUatAccounts(opts: {
  prisma: PrismaClient;
  credentialsFile: string;
  nodeEnv: string | undefined;
}): Promise<UatResult> {
  assertNotProduction(opts.nodeEnv);
  const { prisma, credentialsFile } = opts;
  const stored = new Map(readCredentials(credentialsFile).map((c) => [c.email, c]));
  const result: UatResult = { created: [], unchanged: [], reset: [], phones: { set: 0, kept: 0, taken: 0 } };
  const out: UatCredential[] = [];

  for (const role of UAT_ROLES) {
    const email = uatEmail(role);
    const name = `UAT ${role.split("_").map((w) => w[0] + w.slice(1).toLowerCase()).join(" ")}`;
    const existing = await prisma.user.findUnique({ where: { email } });
    const known = stored.get(email);

    if (existing && known && (await bcrypt.compare(known.password, existing.password))) {
      await prisma.user.update({ where: { id: existing.id }, data: { role, emailVerified: true, isBanned: false } });
      result.unchanged.push(email);
      out.push({ role, email, password: known.password });
      continue;
    }

    const password = crypto.randomBytes(18).toString("base64url"); // 24 characters
    const hash = await bcrypt.hash(password, 10);
    if (existing) {
      await prisma.user.update({
        where: { id: existing.id },
        data: { password: hash, role, emailVerified: true, isBanned: false },
      });
      result.reset.push(email);
    } else {
      await prisma.user.create({
        data: { name, email, password: hash, role, emailVerified: true, emailVerifiedAt: new Date() },
      });
      result.created.push(email);
    }
    out.push({ role, email, password });
  }

  // Phones (W6-0): BnB requests and the host phone reveal need one; listers cannot publish without one.
  for (const role of UAT_ROLES) {
    const u = await prisma.user.findUnique({ where: { email: uatEmail(role) }, select: { id: true, phone: true } });
    if (!u) continue;
    if (u.phone) { result.phones.kept++; continue; }
    const taken = await prisma.user.findUnique({ where: { phone: UAT_PHONES[role] }, select: { id: true } });
    if (taken) { result.phones.taken++; continue; }
    await prisma.user.update({ where: { id: u.id }, data: { phone: standardSeedPhone(UAT_PHONES[role]) } });
    result.phones.set++;
  }

  fs.mkdirSync(path.dirname(credentialsFile), { recursive: true });
  fs.writeFileSync(credentialsFile, JSON.stringify(out, null, 2) + "\n", { mode: 0o600 });
  return result;
}

/* ----------------------- BnB UAT package (H-029, local only) ----------------------- */

export const UAT_BNB_PLAN = "UAT BnB test package (not for sale)";
export const UAT_RENTER_PHONE = "254700000999";
/** CF-3 (A-54): listers publish only with a phone; the UAT lister gets a fake one. */
export const UAT_LISTER_PHONE = "254700000998";

export type UatBnbResult = { planId: string; plan: "created" | "unchanged"; subscription: "created" | "unchanged"; renterPhone: "set" | "unchanged" | "taken" };

/**
 * Gives the UAT lister one active MIXED package with BnB allowances (5 stay listings, 2 stay featured),
 * created directly in the local database (the plan API refuses BNB/MIXED until W4). The plan is
 * INACTIVE, so it is never offered for sale. Also gives the UAT renter a fake phone number, which
 * BnB requests require. Idempotent; refuses NODE_ENV=production before touching the database.
 */
export async function seedUatBnbPackage(opts: { prisma: PrismaClient; nodeEnv: string | undefined }): Promise<UatBnbResult> {
  assertNotProduction(opts.nodeEnv);
  const { prisma } = opts;
  const lister = await prisma.user.findUnique({ where: { email: uatEmail("LISTER") }, select: { id: true } });
  if (!lister) throw new Error("[uat] UAT lister missing: seed the accounts first");
  const result: UatBnbResult = { planId: "", plan: "unchanged", subscription: "unchanged", renterPhone: "unchanged" };

  // W4-B9 (U-5): an admin may rename the seeded plan or put it on sale. Find it by its seeded name, or else
  // through the UAT lister's MIXED subscription (the seed's own), and never change it: no duplicate plan,
  // and never switched back to inactive. Only when neither exists is a new, inactive plan created.
  let plan = await prisma.subscriptionPlan.findUnique({ where: { name: UAT_BNB_PLAN } });
  if (!plan) {
    const mine = await prisma.subscription.findFirst({
      where: { userId: lister.id, plan: { scope: "MIXED" } },
      orderBy: { startedAt: "asc" },
      select: { plan: true },
    });
    plan = mine?.plan ?? null;
  }
  if (!plan) {
    plan = await prisma.subscriptionPlan.create({
      data: { name: UAT_BNB_PLAN, price: 1, durationInDays: 90, totalListings: 1, featuredListings: 0, scope: "MIXED", stayListings: 5, stayFeatured: 2, isActive: false },
    });
    result.plan = "created";
  }
  result.planId = plan.id;
  const active = await prisma.subscription.findFirst({ where: { userId: lister.id, planId: plan.id, isActive: true, expiresAt: { gt: new Date() } } });
  if (!active) {
    await prisma.subscription.create({
      data: { userId: lister.id, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + 90 * 86_400_000), remainingListings: 1, remainingFeatured: 0, remainingStayListings: 5, remainingStayFeatured: 2, isActive: true },
    });
    result.subscription = "created";
  }

  const renter = await prisma.user.findUnique({ where: { email: uatEmail("RENTER") }, select: { id: true, phone: true } });
  if (renter && !renter.phone) {
    const taken = await prisma.user.findUnique({ where: { phone: UAT_RENTER_PHONE }, select: { id: true } });
    if (taken) result.renterPhone = "taken";
    else {
      await prisma.user.update({ where: { id: renter.id }, data: { phone: standardSeedPhone(UAT_RENTER_PHONE) } });
      result.renterPhone = "set";
    }
  }
  const listerPhone = await prisma.user.findUnique({ where: { email: uatEmail("LISTER") }, select: { id: true, phone: true } });
  if (listerPhone && !listerPhone.phone) {
    const taken = await prisma.user.findUnique({ where: { phone: UAT_LISTER_PHONE }, select: { id: true } });
    if (!taken) await prisma.user.update({ where: { id: listerPhone.id }, data: { phone: standardSeedPhone(UAT_LISTER_PHONE) } });
  }
  return result;
}

export type UatTopUpResult = { subscription: "topped-up" | "created"; remaining: { listings: number; featured: number; stayListings: number; stayFeatured: number } };

/**
 * `npm run seed:uat -- --top-up` (Brain ruling, W4): resets the remaining allowances of the UAT lister's
 * seeded MIXED subscription to the seeded plan's values (rental listings/featured and BnB stay
 * listings/featured) and keeps it active for 90 days. Only that subscription is changed; nothing else
 * (allocations, listings, other packages) is touched. Creates the package first if it does not exist.
 * Refuses NODE_ENV=production before touching the database.
 */
export async function topUpUatBnbPackage(opts: { prisma: PrismaClient; nodeEnv: string | undefined }): Promise<UatTopUpResult> {
  assertNotProduction(opts.nodeEnv);
  const { prisma } = opts;
  const seeded = await seedUatBnbPackage(opts);
  const lister = await prisma.user.findUniqueOrThrow({ where: { email: uatEmail("LISTER") }, select: { id: true } });
  const plan = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { id: seeded.planId } });
  const sub = await prisma.subscription.findFirstOrThrow({ where: { userId: lister.id, planId: plan.id, isActive: true }, orderBy: { startedAt: "desc" } });
  const remaining = { listings: plan.totalListings, featured: plan.featuredListings, stayListings: plan.stayListings, stayFeatured: plan.stayFeatured };
  await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      remainingListings: remaining.listings,
      remainingFeatured: remaining.featured,
      remainingStayListings: remaining.stayListings,
      remainingStayFeatured: remaining.stayFeatured,
      expiresAt: new Date(Date.now() + 90 * 86_400_000),
    },
  });
  return { subscription: seeded.subscription === "created" ? "created" : "topped-up", remaining };
}
