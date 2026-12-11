// backend/src/modules/stays/stay.service.ts — host stay listings (A-49, §17.2). Rules live here (SC-7):
// ownership, publish rules, BnB allowances (STAY_LISTING / STAY_FEATURED, never returned, Q-6),
// location privacy and photos. One transaction per state change, the listing row locked.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { AllowanceKind, AllowanceReleaseReason, Prisma, ReservationStatus, StayStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { acceptedType, IMAGE_TYPES, uploadsRoot } from "../../lib/files/fileType";
import { uploadFilePath } from "../../lib/http/uploadUrls";
import { allocate, AllowanceError, releaseStay } from "../allowances/allowance.service";
import { approximatePoint, parseMapLink } from "./geo";
import { hostsNotTakingBookings } from "./hostStatus";
import { listerHasPhone, PHONE_REQUIRED_PROBLEM } from "../properties/listingQuality";
import { currentRules } from "../settings/platformRules";
import type { StayInput } from "./stay.schemas";

type Tx = Prisma.TransactionClient;

export const MAX_PHOTOS = 20;
/** W5b (SC-21): the description minimum is the platform setting listings.descriptionMinChars. */
export const stayDescriptionMin = () => currentRules().listings.descriptionMinChars;

/** Reservation states that keep a listing busy (archiving refused while any exists). */
export const IN_PROGRESS: ReservationStatus[] = [
  ReservationStatus.REQUESTED,
  ReservationStatus.AWAITING_PAYMENT,
  ReservationStatus.PAYMENT_SUBMITTED,
  ReservationStatus.CONFIRMED,
  ReservationStatus.CANCELLATION_REFUND_PENDING,
  ReservationStatus.DISPUTED,
];

export const stayInclude = {
  photos: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
  charges: { orderBy: { position: "asc" } },
  amenities: { include: { amenity: true } },
  host: { select: { id: true, name: true } },
} satisfies Prisma.StayListingInclude;

export type StayRow = Prisma.StayListingGetPayload<{ include: typeof stayInclude }>;

export type Problem = { field: string; code: string; message: string };

/** The publish rules for stays (A-49: A-46-style). */
export function stayPublishProblems(s: { title: string; description: string; county: string | null; nightlyPriceKes: number; maxGuests: number; photoCount: number }): Problem[] {
  const out: Problem[] = [];
  if (!s.title.trim()) out.push({ field: "title", code: "TITLE_REQUIRED", message: "Give the stay a title." });
  if (!s.county?.trim()) out.push({ field: "county", code: "LOCATION_REQUIRED", message: "Choose the county." });
  const STAY_DESCRIPTION_MIN = stayDescriptionMin();
  if (s.description.trim().length < STAY_DESCRIPTION_MIN) out.push({ field: "description", code: "DESCRIPTION_TOO_SHORT", message: `Write a description of at least ${STAY_DESCRIPTION_MIN} characters.` });
  if (!(s.nightlyPriceKes >= 1)) out.push({ field: "nightlyPriceKes", code: "PRICE_REQUIRED", message: "Set a nightly price of at least KES 1." });
  if (!(s.maxGuests >= 1)) out.push({ field: "maxGuests", code: "GUESTS_REQUIRED", message: "Allow at least one guest." });
  if (s.photoCount < 1) out.push({ field: "photos", code: "PHOTO_REQUIRED", message: "Add at least one photo." });
  return out;
}

const problemsOf = (s: StayRow) => stayPublishProblems({ ...s, photoCount: s.photos.length });

function assertPublishable(s: StayRow) {
  const problems = problemsOf(s);
  if (problems.length) throw new DomainError("STAY_QUALITY", 400, problems.map((p) => p.message).join(" "), problems);
}

/* --------------------------------- views --------------------------------- */

export function publicStay(s: StayRow, takingBookings: boolean) {
  return {
    id: s.id,
    slug: s.slug,
    title: s.title,
    description: s.description,
    stayType: s.stayType,
    propertyType: s.propertyType,
    bedrooms: s.bedrooms,
    beds: s.beds,
    bathrooms: s.bathrooms,
    maxGuests: s.maxGuests,
    minNights: s.minNights,
    maxNights: s.maxNights,
    nightlyPriceKes: s.nightlyPriceKes,
    charges: s.charges.map((c) => ({ label: c.label, kind: c.kind, amountKes: c.amountKes })),
    cancellationPolicy: s.cancellationPolicy,
    checkInTime: s.checkInTime,
    checkOutTime: s.checkOutTime,
    county: s.county,
    area: s.area,
    approxLat: s.approxLat,
    approxLng: s.approxLng,
    photos: s.photos.map((p) => ({ id: p.id, url: p.url, position: p.position, alt: p.alt })),
    amenities: s.amenities.map((a) => a.amenity.name).sort(),
    featured: s.featured,
    host: { id: s.host.id, name: s.host.name },
    takingBookings,
    /** W7-3: for the sitemap's lastmod. */
    updatedAt: s.updatedAt.toISOString(),
  };
}

/** Private details: only for the host, admins, and (from CONFIRMED) the booking's guest (§17.2). */
export function privateDetails(s: { exactLat: number | null; exactLng: number | null; mapLink: string | null; estate: string | null; building: string | null; floor: string | null; houseNumber: string | null; checkInDetails: string | null }) {
  return { exactLat: s.exactLat, exactLng: s.exactLng, mapLink: s.mapLink, estate: s.estate, building: s.building, floor: s.floor, houseNumber: s.houseNumber, checkInDetails: s.checkInDetails };
}

export function hostStay(s: StayRow, takingBookings: boolean, hostHasPhone = true) {
  return {
    ...publicStay(s, takingBookings),
    status: s.status,
    publishedAt: s.publishedAt ? s.publishedAt.toISOString() : null,
    suspendedReason: s.suspendedReason,
    ...privateDetails(s),
    // CF-3 (A-54): the checklist also asks for a phone on the host's profile.
    publishProblems: [...problemsOf(s), ...(hostHasPhone ? [] : [PHONE_REQUIRED_PROBLEM])],
  };
}

/* ------------------------------- host reads ------------------------------- */

async function loadOwn(db: Tx | typeof prisma, hostId: string, id: string): Promise<StayRow> {
  const s = await db.stayListing.findUnique({ where: { id }, include: stayInclude });
  // Another host's listing answers 404 too: no existence leak.
  if (!s || s.hostId !== hostId || s.status === StayStatus.ARCHIVED) throw new DomainError("NOT_FOUND", 404, "Stay not found.");
  return s;
}

async function lockOwn(tx: Tx, hostId: string, id: string): Promise<StayRow> {
  await tx.$queryRaw`SELECT "id" FROM "StayListing" WHERE "id" = ${id} FOR UPDATE`;
  return loadOwn(tx, hostId, id);
}

async function view(hostId: string, s: StayRow) {
  const [blocked, phone] = await Promise.all([hostsNotTakingBookings([hostId]), listerHasPhone(prisma, hostId)]);
  return hostStay(s, !blocked.has(hostId), phone);
}

export async function listMyStays(hostId: string) {
  const rows = await prisma.stayListing.findMany({ where: { hostId, status: { not: StayStatus.ARCHIVED } }, include: stayInclude, orderBy: { createdAt: "desc" } });
  const [blocked, phone] = await Promise.all([hostsNotTakingBookings([hostId]), listerHasPhone(prisma, hostId)]);
  const taking = !blocked.has(hostId);
  return rows.map((s) => hostStay(s, taking, phone));
}

export async function getMyStay(hostId: string, id: string) {
  return view(hostId, await loadOwn(prisma, hostId, id));
}

/* ------------------------------ create / edit ------------------------------ */

function slugify(title: string) {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "stay";
  return `${base}-${crypto.randomBytes(4).toString("hex")}`;
}

/** Scalar fields of the input, with location derived (map link → coordinates; exact → approximate). */
function scalarData(id: string, input: StayInput, current?: { exactLat: number | null; exactLng: number | null }) {
  const rest: Partial<StayInput> = { ...input };
  delete rest.charges;
  delete rest.amenities;
  const data = { ...rest } as Prisma.StayListingUncheckedUpdateInput;
  if (input.mapLink) {
    const p = parseMapLink(input.mapLink);
    if (p && input.exactLat === undefined && input.exactLng === undefined) {
      data.exactLat = p.lat;
      data.exactLng = p.lng;
    }
  }
  const lat = data.exactLat !== undefined ? (data.exactLat as number | null) : current?.exactLat ?? null;
  const lng = data.exactLng !== undefined ? (data.exactLng as number | null) : current?.exactLng ?? null;
  if (data.exactLat !== undefined || data.exactLng !== undefined) {
    if ((lat === null) !== (lng === null)) throw new DomainError("VALIDATION_ERROR", 400, "Give both latitude and longitude, or neither.");
    const approx = lat !== null && lng !== null ? approximatePoint(id, lat, lng) : null;
    data.approxLat = approx?.lat ?? null;
    data.approxLng = approx?.lng ?? null;
  }
  return data;
}

async function amenityIds(tx: Tx, names: string[]) {
  const wanted = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  const found = await tx.amenity.findMany({ where: { name: { in: wanted, mode: "insensitive" }, scope: { in: ["STAY", "BOTH"] } }, select: { id: true, name: true } });
  const missing = wanted.filter((n) => !found.some((f) => f.name.toLowerCase() === n.toLowerCase()));
  if (missing.length) throw new DomainError("UNKNOWN_AMENITY", 400, `Unknown amenity: ${missing.join(", ")}.`, { missing });
  return found.map((f) => f.id);
}

async function replaceChildren(tx: Tx, id: string, input: StayInput) {
  if (input.charges) {
    await tx.stayCharge.deleteMany({ where: { listingId: id } });
    if (input.charges.length) await tx.stayCharge.createMany({ data: input.charges.map((c, i) => ({ listingId: id, label: c.label, kind: c.kind, amountKes: c.amountKes, position: i })) });
  }
  if (input.amenities) {
    const ids = await amenityIds(tx, input.amenities);
    await tx.stayAmenity.deleteMany({ where: { listingId: id } });
    if (ids.length) await tx.stayAmenity.createMany({ data: ids.map((amenityId) => ({ listingId: id, amenityId })) });
  }
}

function checkNights(min: number, max: number | null) {
  if (max !== null && max < min) throw new DomainError("VALIDATION_ERROR", 400, "Maximum nights cannot be below minimum nights.");
}

export async function createStay(hostId: string, input: StayInput & { title: string }) {
  checkNights(input.minNights ?? 1, input.maxNights ?? null);
  const s = await prisma.$transaction(async (tx) => {
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 25);
    await tx.stayListing.create({ data: { ...(scalarData(id, input) as Prisma.StayListingUncheckedCreateInput), id, hostId, slug: slugify(input.title), title: input.title } });
    await replaceChildren(tx, id, input);
    return loadOwn(tx, hostId, id);
  });
  return view(hostId, s);
}

export async function updateStay(hostId: string, id: string, input: StayInput) {
  const s = await prisma.$transaction(async (tx) => {
    const cur = await lockOwn(tx, hostId, id);
    if (cur.status === StayStatus.SUSPENDED) throw new DomainError("STAY_SUSPENDED", 409, "This stay is suspended by CribSpot. Contact support.");
    checkNights(input.minNights ?? cur.minNights, input.maxNights !== undefined ? input.maxNights : cur.maxNights);
    await tx.stayListing.update({ where: { id }, data: scalarData(id, input, cur) });
    await replaceChildren(tx, id, input);
    const next = await loadOwn(tx, hostId, id);
    if (next.status === StayStatus.PUBLISHED) assertPublishable(next); // rolls the edit back
    return next;
  });
  return view(hostId, s);
}

/* --------------------------- publish and feature --------------------------- */

function allowanceToDomain(e: unknown): never {
  if (e instanceof AllowanceError) throw new DomainError(e.code, e.httpStatus, e.message);
  throw e;
}

export async function publishStay(hostId: string, id: string) {
  const s = await prisma.$transaction(async (tx) => {
    const cur = await lockOwn(tx, hostId, id);
    if (cur.status === StayStatus.PUBLISHED) return cur;
    if (cur.status === StayStatus.SUSPENDED) throw new DomainError("STAY_SUSPENDED", 409, "This stay is suspended by CribSpot. Contact support.");
    assertPublishable(cur);
    if (!(await listerHasPhone(tx, hostId))) throw new DomainError("STAY_QUALITY", 400, PHONE_REQUIRED_PROBLEM.message, [PHONE_REQUIRED_PROBLEM]); // CF-3 (A-54)
    await allocate(tx, hostId, id, AllowanceKind.STAY_LISTING).catch(allowanceToDomain);
    await tx.stayListing.update({ where: { id }, data: { status: StayStatus.PUBLISHED, publishedAt: new Date(), featured: false } });
    return loadOwn(tx, hostId, id);
  });
  return view(hostId, s);
}

export async function unpublishStay(hostId: string, id: string) {
  const s = await prisma.$transaction(async (tx) => {
    const cur = await lockOwn(tx, hostId, id);
    if (cur.status !== StayStatus.PUBLISHED) throw new DomainError("NOT_PUBLISHED", 409, "This stay is not published.");
    await releaseStay(tx, id, [AllowanceKind.STAY_LISTING], AllowanceReleaseReason.UNPUBLISHED);
    await releaseStay(tx, id, [AllowanceKind.STAY_FEATURED], AllowanceReleaseReason.UNFEATURED);
    await tx.stayListing.update({ where: { id }, data: { status: StayStatus.UNPUBLISHED, featured: false } });
    return loadOwn(tx, hostId, id);
  });
  return view(hostId, s);
}

export async function featureStay(hostId: string, id: string, on: boolean) {
  const s = await prisma.$transaction(async (tx) => {
    const cur = await lockOwn(tx, hostId, id);
    if (on) {
      if (cur.status !== StayStatus.PUBLISHED) throw new DomainError("NOT_PUBLISHED", 409, "Publish the stay before featuring it.");
      if (cur.featured) return cur;
      await allocate(tx, hostId, id, AllowanceKind.STAY_FEATURED).catch(allowanceToDomain);
      await tx.stayListing.update({ where: { id }, data: { featured: true } });
    } else {
      if (!cur.featured) return cur;
      await releaseStay(tx, id, [AllowanceKind.STAY_FEATURED], AllowanceReleaseReason.UNFEATURED);
      await tx.stayListing.update({ where: { id }, data: { featured: false } });
    }
    return loadOwn(tx, hostId, id);
  });
  return view(hostId, s);
}

export async function archiveStay(hostId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockOwn(tx, hostId, id);
    const busy = await tx.reservation.count({ where: { listingId: id, status: { in: IN_PROGRESS } } });
    if (busy) throw new DomainError("STAY_HAS_ACTIVE_RESERVATIONS", 409, "This stay has requests or bookings in progress. Finish or cancel them first.");
    await releaseStay(tx, id, [AllowanceKind.STAY_LISTING, AllowanceKind.STAY_FEATURED], AllowanceReleaseReason.ARCHIVED);
    await tx.stayListing.update({ where: { id }, data: { status: StayStatus.ARCHIVED, archivedAt: new Date(), featured: false } });
    return { id, status: "ARCHIVED" as const };
  });
}

/* ---------------------------------- photos ---------------------------------- */

export async function addPhoto(hostId: string, id: string, file: { buffer: Buffer } | undefined, alt?: string) {
  if (!file) throw new DomainError("NO_FILE", 400, "Choose a photo to upload (field name `file`).");
  const type = acceptedType(file.buffer, IMAGE_TYPES);
  if (!type) throw new DomainError("UNSUPPORTED_FILE_TYPE", 415, "Upload a JPEG, PNG, GIF or WebP image.");
  return prisma.$transaction(async (tx) => {
    await lockOwn(tx, hostId, id);
    const count = await tx.stayPhoto.count({ where: { listingId: id } });
    if (count >= MAX_PHOTOS) throw new DomainError("TOO_MANY_PHOTOS", 400, `A stay can have at most ${MAX_PHOTOS} photos.`);
    const dir = path.join(uploadsRoot(), "stays", id);
    fs.mkdirSync(dir, { recursive: true });
    const name = crypto.randomBytes(10).toString("hex") + type.ext;
    fs.writeFileSync(path.join(dir, name), file.buffer);
    const p = await tx.stayPhoto.create({ data: { listingId: id, url: `/uploads/stays/${id}/${name}`, position: count, alt: alt?.trim().slice(0, 200) || null } });
    return { id: p.id, url: p.url, position: p.position, alt: p.alt };
  });
}

export async function removePhoto(hostId: string, id: string, photoId: string) {
  const url = await prisma.$transaction(async (tx) => {
    const cur = await lockOwn(tx, hostId, id);
    const photo = cur.photos.find((p) => p.id === photoId);
    if (!photo) throw new DomainError("NOT_FOUND", 404, "Photo not found.");
    if (cur.status === StayStatus.PUBLISHED && cur.photos.length <= 1) throw new DomainError("STAY_QUALITY", 400, "A published stay keeps at least one photo.", [{ field: "photos", code: "PHOTO_REQUIRED", message: "Add at least one photo." }]);
    await tx.stayPhoto.delete({ where: { id: photoId } });
    return photo.url;
  });
  const abs = uploadFilePath(url, uploadsRoot());
  if (abs) fs.promises.unlink(abs).catch(() => undefined);
  return { ok: true as const };
}

export async function reorderPhotos(hostId: string, id: string, photoIds: string[]) {
  return prisma.$transaction(async (tx) => {
    const cur = await lockOwn(tx, hostId, id);
    const have = cur.photos.map((p) => p.id).sort();
    if (have.length !== photoIds.length || [...photoIds].sort().some((x, i) => x !== have[i])) throw new DomainError("VALIDATION_ERROR", 400, "List every photo of this stay exactly once.");
    for (const [i, pid] of photoIds.entries()) await tx.stayPhoto.update({ where: { id: pid }, data: { position: i } });
    const photos = await tx.stayPhoto.findMany({ where: { listingId: id }, orderBy: { position: "asc" } });
    return photos.map((p) => ({ id: p.id, url: p.url, position: p.position, alt: p.alt }));
  });
}
