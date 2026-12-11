// backend/src/modules/stays/public.service.ts — public stays: search, detail, availability, quote, and
// the host's manual date blocks (A-49 §17.2, §17.5, §17.6). Never returns private location details.
import { Prisma, StayStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { hostsNotTakingBookings, isSuspended, notSuspendedHost } from "./hostStatus";
import { addDays, nightsBetween, priceStay, stayRange, toDate, todayNairobi, ymd } from "./pricing";
import { publicStay, stayInclude, type StayRow } from "./stay.service";

const isPg = (e: unknown, code: string) => (e as { code?: string; meta?: { code?: string } })?.code === code || String((e as Error)?.message ?? "").includes(code);
/** An exclusion-constraint violation (23P01) from Prisma, raw or wrapped. */
export const isOverlap = (e: unknown) => isPg(e, "23P01") || /StayCalendarEntry_no_overlap|exclusion constraint/i.test(String((e as Error)?.message ?? ""));

/** A published stay whose host is not suspended (else 404: invisible to the public). */
async function loadPublic(idOrSlug: string): Promise<StayRow & { host: { id: string; name: string } }> {
  const s = await prisma.stayListing.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }], status: StayStatus.PUBLISHED, host: notSuspendedHost() },
    include: stayInclude,
  });
  if (!s) throw new DomainError("NOT_FOUND", 404, "Stay not found.");
  return s;
}

export async function getPublicStay(idOrSlug: string) {
  const s = await loadPublic(idOrSlug);
  const blocked = await hostsNotTakingBookings([s.hostId]);
  return publicStay(s, !blocked.has(s.hostId));
}

/** Blocked ranges only (no reasons, no guests), within a window of at most 400 days. */
export async function availability(id: string, from?: string, to?: string) {
  const s = await loadPublic(id);
  const start = toDate(from ?? todayNairobi());
  const end = to ? toDate(to) : addDays(start, 180);
  const days = nightsBetween(start, end);
  if (days < 1 || days > 400) throw new DomainError("INVALID_DATES", 400, "Ask for a window of 1 to 400 days.");
  const rows = await prisma.stayCalendarEntry.findMany({
    where: { listingId: s.id, active: true, startDate: { lt: end }, endDate: { gt: start } },
    select: { startDate: true, endDate: true },
    orderBy: { startDate: "asc" },
  });
  return { from: ymd(start), to: ymd(end), blocked: rows.map((r) => ({ start: ymd(r.startDate), end: ymd(r.endDate) })) };
}

export async function quote(id: string, checkIn: string, checkOut: string, guests: number) {
  const s = await loadPublic(id);
  const range = stayRange(checkIn, checkOut);
  const problems: string[] = [];
  if (range.nights < s.minNights) problems.push(`The minimum stay is ${s.minNights} night${s.minNights === 1 ? "" : "s"}.`);
  if (s.maxNights !== null && range.nights > s.maxNights) problems.push(`The maximum stay is ${s.maxNights} nights.`);
  if (guests > s.maxGuests) problems.push(`This stay sleeps at most ${s.maxGuests} guest${s.maxGuests === 1 ? "" : "s"}.`);
  const overlap = await prisma.stayCalendarEntry.count({ where: { listingId: s.id, active: true, startDate: { lt: range.checkOut }, endDate: { gt: range.checkIn } } });
  if (overlap) problems.push("Those dates are not available.");
  const takingBookings = !(await hostsNotTakingBookings([s.hostId])).has(s.hostId);
  if (!takingBookings) problems.push("Not taking bookings right now.");
  return { stayId: s.id, checkIn, checkOut, guests, ...priceStay(s.nightlyPriceKes, range.nights, s.charges), available: problems.length === 0, problems };
}

export type SearchQuery = {
  county?: string;
  area?: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  minPrice?: number;
  maxPrice?: number;
  type?: "ENTIRE_PLACE" | "PRIVATE_ROOM" | "BUNK_BED" | "SHARED_SPACE";
  amenities?: string;
  page?: number;
  perPage?: number;
};

export async function search(q: SearchQuery) {
  const where: Prisma.StayListingWhereInput = { status: StayStatus.PUBLISHED, host: notSuspendedHost() };
  const and: Prisma.StayListingWhereInput[] = [];
  if (q.county) and.push({ county: { equals: q.county, mode: "insensitive" } });
  if (q.area) and.push({ area: { contains: q.area, mode: "insensitive" } });
  if (q.guests) and.push({ maxGuests: { gte: q.guests } });
  if (q.type) and.push({ stayType: q.type });
  if (q.minPrice !== undefined) and.push({ nightlyPriceKes: { gte: q.minPrice } });
  if (q.maxPrice !== undefined) and.push({ nightlyPriceKes: { lte: q.maxPrice } });
  for (const name of (q.amenities ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20)) {
    and.push({ amenities: { some: { amenity: { name: { equals: name, mode: "insensitive" } } } } });
  }
  let nights = 1;
  if (q.checkIn || q.checkOut) {
    if (!q.checkIn || !q.checkOut) throw new DomainError("INVALID_DATES", 400, "Give both check-in and check-out.");
    const r = stayRange(q.checkIn, q.checkOut);
    nights = r.nights;
    // SC-13 ledger: exclude every listing with an overlapping active entry (half-open ranges).
    and.push({ calendarEntries: { none: { active: true, startDate: { lt: r.checkOut }, endDate: { gt: r.checkIn } } } });
    and.push({ minNights: { lte: nights } });
    and.push({ OR: [{ maxNights: null }, { maxNights: { gte: nights } }] });
  }
  if (and.length) where.AND = and;
  const perPage = Math.min(Math.max(q.perPage ?? 20, 1), 50);
  const page = Math.max(q.page ?? 1, 1);
  const [rows, total] = await Promise.all([
    prisma.stayListing.findMany({ where, include: stayInclude, orderBy: [{ featured: "desc" }, { publishedAt: "desc" }, { id: "asc" }], take: perPage, skip: (page - 1) * perPage }),
    prisma.stayListing.count({ where }),
  ]);
  const blocked = await hostsNotTakingBookings(rows.map((r) => r.hostId));
  return {
    page,
    perPage,
    total,
    nights,
    dates: q.checkIn ? { checkIn: q.checkIn, checkOut: q.checkOut } : null,
    items: rows.map((s) => {
      const p = priceStay(s.nightlyPriceKes, nights, s.charges);
      const pub = publicStay(s, !blocked.has(s.hostId));
      return { ...pub, description: pub.description.slice(0, 300), price: { nights, totalKes: p.totalKes, nightlyPriceKes: s.nightlyPriceKes, forDates: !!q.checkIn } };
    }),
  };
}

/* ----------------------------- host date blocks ----------------------------- */

async function ownListing(hostId: string, id: string) {
  const s = await prisma.stayListing.findUnique({ where: { id }, select: { id: true, hostId: true, status: true } });
  if (!s || s.hostId !== hostId || s.status === StayStatus.ARCHIVED) throw new DomainError("NOT_FOUND", 404, "Stay not found.");
  return s;
}

export async function listBlocks(hostId: string, id: string) {
  await ownListing(hostId, id);
  const rows = await prisma.stayCalendarEntry.findMany({ where: { listingId: id, active: true, endDate: { gt: toDate(todayNairobi()) } }, orderBy: { startDate: "asc" }, include: { reservation: { select: { code: true, status: true } } } });
  return rows.map((r) => ({ id: r.id, kind: r.kind, start: ymd(r.startDate), end: ymd(r.endDate), note: r.note, reservation: r.reservation ? { code: r.reservation.code, status: r.reservation.status } : null }));
}

export async function addBlock(hostId: string, id: string, startDate: string, endDate: string, note?: string) {
  await ownListing(hostId, id);
  const r = stayRange(startDate, endDate);
  try {
    const e = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"stay-ledger:" + id}))`; // same lock as requests
      return tx.stayCalendarEntry.create({ data: { listingId: id, startDate: r.checkIn, endDate: r.checkOut, kind: "HOST_BLOCK", note: note ?? null, createdById: hostId } });
    });
    return { id: e.id, kind: e.kind, start: ymd(e.startDate), end: ymd(e.endDate), note: e.note, reservation: null };
  } catch (e) {
    if (isOverlap(e)) throw new DomainError("DATES_UNAVAILABLE", 409, "Those dates overlap a booking, a request or another block.");
    throw e;
  }
}

export async function removeBlock(hostId: string, id: string, blockId: string) {
  await ownListing(hostId, id);
  const { count } = await prisma.stayCalendarEntry.updateMany({ where: { id: blockId, listingId: id, kind: "HOST_BLOCK", active: true }, data: { active: false } });
  if (!count) throw new DomainError("NOT_FOUND", 404, "Block not found.");
  return { ok: true as const };
}

export { isSuspended };
