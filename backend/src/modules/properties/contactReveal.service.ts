// backend/src/modules/properties/contactReveal.service.ts — masked lister contact reveal (T-033, §16.8, A-28).
import crypto from "crypto";
import { ContactChannel, ListingStatus, StayStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { env } from "../../config/env";
import { notSuspendedHost } from "../stays/hostStatus";
import { currentRules, getRules } from "../settings/platformRules";
import { normaliseKenyanMsisdn } from "../../lib/phone";
import { trackServer } from "../analytics/events";

const standardPhone = (raw: string | null | undefined) => (raw?.trim() ? normaliseKenyanMsisdn(raw) ?? raw.trim() : null);

/** W5b (SC-21): the per-hour limits are platform settings (listings.contactReveals*); read at call time. */
export const REVEAL_LIMITS = {
  /** New reveals one visitor (IP) may make per hour. */
  get perVisitorPerHour() {
    return currentRules().listings.contactRevealsPerVisitorPerHour;
  },
  /** New reveals one listing may receive per hour. */
  get perListingPerHour() {
    return currentRules().listings.contactRevealsPerListingPerHour;
  },
  /** Lead de-duplication (not a rule users meet): a repeat reveal within this window is not a new lead. */
  dedupeHours: 24,
};

/** Keyed hash of the client IP: the IP itself is never stored. */
export function hashIp(ip: string | undefined | null): string {
  return crypto.createHmac("sha256", env.JWT_SECRET).update(`contact-reveal:${ip ?? "unknown"}`).digest("hex");
}

export type RevealResult =
  | { kind: "OK"; value: string; recorded: boolean }
  | { kind: "NOT_FOUND" }
  | { kind: "NOT_AVAILABLE" }
  | { kind: "RATE_LIMITED" };

export async function revealContact(input: {
  propertyId: string;
  channel: "phone" | "email";
  ip: string | undefined;
  userId: string | null;
}): Promise<RevealResult> {
  const property = await prisma.property.findUnique({
    where: { id: input.propertyId },
    select: { id: true, status: true, lister: { select: { phone: true, email: true } } },
  });
  if (!property || property.status !== ListingStatus.PUBLISHED) return { kind: "NOT_FOUND" };

  // W6c: phones in the one standard (2547…/2541…), even when stored in an older form.
  const value = input.channel === "phone" ? standardPhone(property.lister?.phone) : property.lister?.email;
  if (!value) return { kind: "NOT_AVAILABLE" };

  const channel = input.channel === "phone" ? ContactChannel.PHONE : ContactChannel.EMAIL;
  return recordReveal({ propertyId: property.id }, channel, value, input.ip, input.userId);
}

/**
 * The shared rule: a repeat reveal by the same visitor of the same listing and channel within 24 h is not a new
 * lead; otherwise DB-counted limits per visitor and per listing, then one ContactReveal row (IP hashed).
 */
async function recordReveal(target: { propertyId: string } | { stayListingId: string }, channel: ContactChannel, value: string, ip: string | undefined, userId: string | null): Promise<RevealResult> {
  const ipHash = hashIp(ip);
  const now = Date.now();
  const repeat = await prisma.contactReveal.findFirst({
    where: { ...target, channel, ipHash, createdAt: { gte: new Date(now - REVEAL_LIMITS.dedupeHours * 3_600_000) } },
    select: { id: true },
  });
  if (repeat) return { kind: "OK", value, recorded: false };

  await getRules(); // fresh limits
  const hourAgo = new Date(now - 3_600_000);
  const [byVisitor, byListing] = await Promise.all([
    prisma.contactReveal.count({ where: { ipHash, createdAt: { gte: hourAgo } } }),
    prisma.contactReveal.count({ where: { ...target, createdAt: { gte: hourAgo } } }),
  ]);
  if (byVisitor >= REVEAL_LIMITS.perVisitorPerHour || byListing >= REVEAL_LIMITS.perListingPerHour) {
    return { kind: "RATE_LIMITED" };
  }

  await prisma.contactReveal.create({ data: { ...target, channel, ipHash, userId } });
  trackServer("contact_revealed", { service: "propertyId" in target ? "RENTALS" : "BNB", userId, subjectId: "propertyId" in target ? target.propertyId : target.stayListingId }); // W7-5
  return { kind: "OK", value, recorded: true };
}

/**
 * CF-3 (A-54): the host's phone on a BnB stay page. Only a PUBLISHED stay of a host who is not suspended
 * (the same visibility as the public stay page); phone only — never the email.
 */
export async function revealStayPhone(input: { stayId: string; ip: string | undefined; userId: string | null }): Promise<RevealResult> {
  const now = new Date();
  const stay = await prisma.stayListing.findFirst({
    where: { id: input.stayId, status: StayStatus.PUBLISHED, host: notSuspendedHost(now) },
    select: { id: true, host: { select: { phone: true } } },
  });
  if (!stay) return { kind: "NOT_FOUND" };
  const value = standardPhone(stay.host.phone);
  if (!value) return { kind: "NOT_AVAILABLE" };
  return recordReveal({ stayListingId: stay.id }, ContactChannel.PHONE, value, input.ip, input.userId);
}

/** Lead counts for a lister's own listings. */
export async function leadsFor(listerId: string) {
  const since30 = new Date(Date.now() - 30 * 86_400_000);
  const where = { property: { listerId } }; // rentals only; stay reveals are counted per stay (CF-3)
  const [total, last30Days, phone, email, grouped] = await Promise.all([
    prisma.contactReveal.count({ where }),
    prisma.contactReveal.count({ where: { ...where, createdAt: { gte: since30 } } }),
    prisma.contactReveal.count({ where: { ...where, channel: ContactChannel.PHONE } }),
    prisma.contactReveal.count({ where: { ...where, channel: ContactChannel.EMAIL } }),
    prisma.contactReveal.groupBy({ by: ["propertyId"], where, _count: { _all: true } }),
  ]);
  const titles = await prisma.property.findMany({
    where: { id: { in: grouped.map((g) => g.propertyId).filter((x): x is string => !!x) } },
    select: { id: true, title: true },
  });
  const titleOf = new Map(titles.map((t) => [t.id, t.title]));
  const byListing = grouped
    .filter((g): g is typeof g & { propertyId: string } => !!g.propertyId)
    .map((g) => ({ propertyId: g.propertyId, title: titleOf.get(g.propertyId) ?? "", total: g._count._all }))
    .sort((a, b) => b.total - a.total);
  return { total, last30Days, phone, email, byListing };
}
