// backend/scripts/demo/seedDemoPhotos.ts — W7j (A-68): realistic demo data with real photos for the client
// demo, on the owner's LOCAL dev database only (never production; see demoPhotosRules.assertDemoTarget).
//
// What it does, idempotently (a second run changes nothing):
//  1. Photos on published listings: an old demo illustration, the generated PNG stand-in or a missing file is
//     replaced by a matching Unsplash set (manifest unsplash-manifest.json; downloaded once into the git-ignored
//     .cache/unsplash/); a listing with real photos is only topped up to 5. Real uploads are never removed.
//  2. Three demo listers (@demo.cribspot.test) with a demo package, a phone and a demo till/paybill, and new
//     rentals and stays created and published through the normal services and allowance rules.
//  3. Phones for owners of published listings without one; saved rentals/stays and two confirmed alerts for
//     the UAT renter. Reservations, payments, the ledger, wallets and withdrawals are never touched.
// Records are found again by owner + title (listings), email (users), plan name and labels — no schema change.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import type { PrismaClient } from "@prisma/client";
import { ListingStatus, StayStatus } from "@prisma/client";
import { uatEmail } from "../uat/seedUat";
import { featureInTx, publishInTx } from "../../src/modules/allowances/allowance.service";
import { assertListerHasPhone, assertPublishable } from "../../src/modules/properties/listingQuality";
import { addPhoto, createStay, publishStay, removePhoto, reorderPhotos } from "../../src/modules/stays/stay.service";
import { createMethod } from "../../src/modules/stays/paymentMethods";
import { acceptedType, uploadsRoot, IMAGE_TYPES } from "../../src/lib/files/fileType";
import { uploadFilePath } from "../../src/lib/http/uploadUrls";
import { normaliseKenyanMsisdn } from "../../src/lib/phone";
import { generatedPng } from "./seedDemo";
import { illustrationHashes, isDemoIllustration, pickRentalSet, pickStaySet, sha256 } from "./demoPhotosRules";

type Manifest = { source: string; urlTemplate: string; note: string; rentals: Record<string, string[]>; stays: Record<string, string[]>; blogCovers: string[] };
export const MANIFEST_PATH = path.join(__dirname, "unsplash-manifest.json");
export const CACHE_DIR = path.join(__dirname, ".cache", "unsplash");
export const DEMO_DOMAIN = "demo.cribspot.test";
export const DEMO_PLAN = "Demo package (not for sale)";
export const DEMO_SHARED_PHONE = "0712345678"; // owner-approved demo number (A-68), NOT the owner's number
const MIN_PHOTOS = 5;
/** Demo stays that must have their own set (W7j follow-up: Nyali had reused the Diani stay's pool-villa-1). */
export const DEDICATED_STAY_SETS: Record<string, string> = { "Sea-view apartment in Nyali": "sea-view-apartment-1" };

// ---------------------------------------------------------------------------------------------- the data
type Lister = { key: string; name: string; email: string; phone: string; method: Parameters<typeof createMethod>[1] };
export const DEMO_LISTERS: Lister[] = [
  { key: "wanjiru", name: "Wanjiru Kamau", email: `wanjiru.kamau@${DEMO_DOMAIN}`, phone: "254700000971", method: { type: "MPESA_TILL", tillNumber: "5234567", label: "Demo till", instructions: "Pay to the till, then enter the M-PESA code on your trip page." } },
  { key: "pwani", name: "Pwani Coastal Homes", email: `bookings.pwani@${DEMO_DOMAIN}`, phone: "254700000972", method: { type: "MPESA_PAYBILL", businessNumber: "4012345", accountReference: "Your booking code", label: "Demo paybill", instructions: "Use your booking code as the account number." } },
  { key: "otieno", name: "Otieno Ochieng", email: `otieno.ochieng@${DEMO_DOMAIN}`, phone: "254700000973", method: { type: "MPESA_TILL", tillNumber: "5345678", label: "Demo till", instructions: "Pay to the till, then enter the M-PESA code on your trip page." } },
];

type Rental = {
  lister: string;
  title: string;
  county: string;
  constituency: string;
  ward: string;
  area: string;
  description: string;
  amenities: string[];
  featured?: boolean;
  unit: { type: string; bedrooms: number; bathrooms: number; rent: number; available: number };
};

export const NEW_RENTALS: Rental[] = [
  {
    lister: "wanjiru", title: "Studio apartment in Westlands", county: "Nairobi", constituency: "Westlands", ward: "Parklands/Highridge", area: "Westlands", featured: true,
    description: "A bright studio on the sixth floor with a fitted kitchenette, a walk-in shower and a small balcony. The building has a lift, a gym and a backup generator. Westlands restaurants, offices and the expressway are a short walk away. Suits a young professional who wants a lock-and-leave home.",
    amenities: ["Lift", "Gym", "Backup Generator", "Balcony", "24/7 Security"],
    unit: { type: "Studio", bedrooms: 0, bathrooms: 1, rent: 35000, available: 2 },
  },
  {
    lister: "wanjiru", title: "Two-bedroom apartment in South B", county: "Nairobi", constituency: "Starehe", ward: "Nairobi South", area: "South B",
    description: "A well-kept two-bedroom apartment in a quiet court off Mchumbu Road, with a master en-suite, a separate dining area and plenty of storage. Water is stored on site and there is covered parking. Shops, schools and matatus to town are close by.",
    amenities: ["Parking", "Backup Generator", "CCTV", "24/7 Security"],
    unit: { type: "Apartment", bedrooms: 2, bathrooms: 2, rent: 32000, available: 1 },
  },
  {
    lister: "wanjiru", title: "One-bedroom apartment in Ruaka", county: "Kiambu", constituency: "Kiambaa", ward: "Ndenderu", area: "Ruaka",
    description: "A modern one-bedroom apartment with an open-plan kitchen, a balcony and a borehole supply. The block has a lift, CCTV and a caretaker. Two Rivers Mall and the Limuru Road matatus are a few minutes away.",
    amenities: ["Lift", "Balcony", "Parking", "CCTV"],
    unit: { type: "Apartment", bedrooms: 1, bathrooms: 1, rent: 22000, available: 3 },
  },
  {
    lister: "wanjiru", title: "Three-bedroom maisonette in Thindigua", county: "Kiambu", constituency: "Kiambu", ward: "Ting'ang'a", area: "Thindigua", featured: true,
    description: "A spacious three-bedroom maisonette in a gated estate along Kiambu Road, with a private garden, a master en-suite and a domestic worker's room. There is parking for two cars and reliable water. Good schools and Ridgeways are nearby.",
    amenities: ["Garden", "Own Compound", "Parking", "24/7 Security"],
    unit: { type: "Townhouse", bedrooms: 3, bathrooms: 3, rent: 75000, available: 1 },
  },
  {
    lister: "otieno", title: "Two-bedroom apartment in Elgon View, Eldoret", county: "Uasin Gishu", constituency: "Kesses", ward: "Racecourse", area: "Elgon View",
    description: "A sunny two-bedroom apartment in leafy Elgon View, with a large living room, a fitted kitchen and a balcony. The compound is secure and has parking. The town centre and Eldoret's hospitals are a short drive away.",
    amenities: ["Parking", "Balcony", "24/7 Security"],
    unit: { type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 25000, available: 2 },
  },
  {
    lister: "otieno", title: "Three-bedroom apartment in Syokimau", county: "Machakos", constituency: "Mavoko", ward: "Syokimau/Mulolongo", area: "Syokimau",
    description: "A three-bedroom apartment with a master en-suite, a guest toilet and a balcony with open views. Residents share a swimming pool and a gym, and the block has a lift and a backup generator. The SGR station and the expressway are close.",
    amenities: ["Swimming Pool", "Gym", "Lift", "Backup Generator", "Parking"],
    unit: { type: "Apartment", bedrooms: 3, bathrooms: 2, rent: 45000, available: 2 },
  },
  {
    lister: "otieno", title: "One-bedroom apartment in Kitengela", county: "Kajiado", constituency: "Kajiado East", ward: "Kitengela", area: "Kitengela",
    description: "An affordable one-bedroom apartment with tiled floors, a kitchen with cabinets and a shower with hot water. The compound is gated with CCTV and parking. Kitengela town and the Namanga Road are within walking distance.",
    amenities: ["CCTV", "Parking", "24/7 Security"],
    unit: { type: "Apartment", bedrooms: 1, bathrooms: 1, rent: 15000, available: 4 },
  },
];

type NewStay = Parameters<typeof createStay>[1] & { title: string; lister: string };
const RULES = "House rules: no smoking indoors, no parties, and quiet hours after 22:00.";
export const NEW_STAYS: NewStay[] = [
  {
    lister: "pwani", title: "Beach house in Watamu",
    description: `A three-bedroom beach house a few steps from the white sand of Watamu, with a shaded veranda, a garden and a cook on request. Snorkel in the marine park or visit Gede ruins nearby. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Beach house", bedrooms: 3, beds: 4, bathrooms: 3, maxGuests: 6, minNights: 2, maxNights: 30,
    nightlyPriceKes: 18000, cancellationPolicy: "MODERATE", checkInTime: "14:00", checkOutTime: "10:00",
    county: "Kilifi", area: "Watamu", exactLat: -3.3546, exactLng: 40.0236, estate: "Watamu Beach Road", houseNumber: "House 7",
    checkInDetails: "The caretaker, Kahindi, meets you at the gate with the keys.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 3000 }], amenities: ["Garden", "Parking", "Balcony", "24/7 Security"],
  },
  {
    lister: "pwani", title: "Pool villa on Kilifi Creek",
    description: `A four-bedroom villa with a private pool and a deck over Kilifi Creek, ideal for families and friends. Kayaks are available and Bofa beach is a short drive. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Villa", bedrooms: 4, beds: 5, bathrooms: 4, maxGuests: 8, minNights: 2, maxNights: 30,
    nightlyPriceKes: 25000, cancellationPolicy: "FIRM", checkInTime: "14:00", checkOutTime: "10:00",
    county: "Kilifi", area: "Kilifi", exactLat: -3.6305, exactLng: 39.8499, estate: "Mnarani", houseNumber: "Villa 3",
    checkInDetails: "Collect the keys from the guard house; show your booking code.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 4000 }], amenities: ["Swimming Pool", "Garden", "Parking", "Backup Generator"],
  },
  {
    lister: "pwani", title: "Beach cottage in Malindi",
    description: `A cosy two-bedroom cottage in a palm garden near Silversands beach, with a kitchen, a shaded terrace and fans in every room. The old town and the marine park are close by. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Beach cottage", bedrooms: 2, beds: 2, bathrooms: 1, maxGuests: 4, minNights: 1, maxNights: 30,
    nightlyPriceKes: 9500, cancellationPolicy: "FLEXIBLE", checkInTime: "13:00", checkOutTime: "10:00",
    county: "Kilifi", area: "Malindi", exactLat: -3.2192, exactLng: 40.1169, estate: "Silversands", houseNumber: "Cottage 2",
    checkInDetails: "Call the host when you reach Silversands Road; the keys are with the caretaker.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 1500 }], amenities: ["Garden", "Parking"],
  },
  {
    lister: "otieno", title: "Tented camp near the Maasai Mara",
    description: `A spacious safari tent with an en-suite bathroom and a private deck on the edge of the reserve, with game drives arranged on request. Hear the lions at night and wake to the plains at sunrise. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Safari tent", bedrooms: 1, beds: 1, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 14,
    nightlyPriceKes: 22000, cancellationPolicy: "FIRM", checkInTime: "12:00", checkOutTime: "10:00",
    county: "Narok", area: "Maasai Mara", exactLat: -1.4061, exactLng: 35.0102,
    checkInDetails: "The camp manager meets you at the Sekenani gate road junction.",
    charges: [], amenities: ["Parking", "24/7 Security"],
  },
  {
    lister: "wanjiru", title: "Safari lodge room near Nanyuki",
    description: `A stone-built lodge room on a Laikipia ranch with views of Mount Kenya, a fireplace and meals in the main house. Walk with a ranger or visit Ol Pejeta for the day. ${RULES}`,
    stayType: "PRIVATE_ROOM", propertyType: "Safari lodge", bedrooms: 1, beds: 2, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 21,
    nightlyPriceKes: 14000, cancellationPolicy: "MODERATE", checkInTime: "13:00", checkOutTime: "10:00",
    county: "Laikipia", area: "Nanyuki", exactLat: 0.0167, exactLng: 37.0742,
    checkInDetails: "Report to the ranch gate on the Nanyuki–Rumuruti road; the lodge is signposted.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 1000 }], amenities: ["Garden", "Parking"],
  },
  {
    lister: "wanjiru", title: "Tea-country cottage in Limuru",
    description: `A one-bedroom cottage among the tea fields, with a fireplace, a reading nook and a small kitchen. Ideal for a quiet weekend outside Nairobi; tea farm tours are close by. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Cottage", bedrooms: 1, beds: 1, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 30,
    nightlyPriceKes: 7000, cancellationPolicy: "FLEXIBLE", checkInTime: "14:00", checkOutTime: "10:00",
    county: "Kiambu", area: "Limuru", exactLat: -1.1136, exactLng: 36.642,
    checkInDetails: "The keys are in a lockbox by the door; the code is in your trip page once confirmed.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 1000 }], amenities: ["Garden", "Parking"],
  },
  {
    lister: "otieno", title: "Private room in a lake-view home, Kisumu",
    description: `A private room with its own bathroom in a family home in Milimani, with a view of Lake Victoria from the terrace. Breakfast is available on request, and the Kisumu waterfront is a short drive. ${RULES}`,
    stayType: "PRIVATE_ROOM", propertyType: "House", bedrooms: 1, beds: 1, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 14,
    nightlyPriceKes: 4000, cancellationPolicy: "FLEXIBLE", checkInTime: "12:00", checkOutTime: "10:00",
    county: "Kisumu", area: "Milimani", exactLat: -0.0917, exactLng: 34.768,
    checkInDetails: "Call the host when you reach the Milimani roundabout.",
    charges: [], amenities: ["Garden", "Parking"],
  },
  {
    lister: "otieno", title: "Safari lodge near Amboseli",
    description: `A two-bedroom lodge cottage with views of Kilimanjaro on clear mornings, a shaded veranda and a dining room in the main lodge. Elephant herds pass close by and game drives can be arranged. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Safari lodge", bedrooms: 2, beds: 3, bathrooms: 2, maxGuests: 4, minNights: 1, maxNights: 14,
    nightlyPriceKes: 16000, cancellationPolicy: "FIRM", checkInTime: "12:00", checkOutTime: "10:00",
    county: "Kajiado", area: "Amboseli", exactLat: -2.6527, exactLng: 37.2606,
    checkInDetails: "The lodge is signposted from Kimana; the reception closes at 21:00.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 2000 }], amenities: ["Parking", "24/7 Security"],
  },
  {
    lister: "pwani", title: "Sea-view apartment in Nyali",
    description: `A two-bedroom apartment with a balcony over the Indian Ocean, a shared pool and air conditioning in both bedrooms. Nyali beach and the city mall are a short walk away. ${RULES}`,
    stayType: "ENTIRE_PLACE", propertyType: "Apartment", bedrooms: 2, beds: 3, bathrooms: 2, maxGuests: 4, minNights: 1, maxNights: 30,
    nightlyPriceKes: 8500, cancellationPolicy: "MODERATE", checkInTime: "14:00", checkOutTime: "10:00",
    county: "Mombasa", area: "Nyali", exactLat: -4.0435, exactLng: 39.7186, building: "Ocean Court", floor: "5", houseNumber: "5C",
    checkInDetails: "Collect the keys from reception; show your booking code.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 1500 }], amenities: ["Swimming Pool", "Lift", "Parking", "Balcony"],
  },
];

// ---------------------------------------------------------------------------------------------- photos
export function loadManifest(): Manifest {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
}

/** One manifest photo, from the cache or downloaded once (must be a real JPEG/PNG/WebP). */
async function photo(m: Manifest, id: string): Promise<Buffer> {
  const file = path.join(CACHE_DIR, `${id}.jpg`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(m.urlTemplate.replace("{id}", id));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (!acceptedType(buf, IMAGE_TYPES)) throw new Error("not an image");
      fs.writeFileSync(file, buf);
      return buf;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`download of photo ${id} failed (${last})`);
}

function readUpload(url: string): Buffer | null {
  const abs = uploadFilePath(url, uploadsRoot());
  return abs && fs.existsSync(abs) ? fs.readFileSync(abs) : null;
}

// ---------------------------------------------------------------------------------------------- result
export type Change = { kind: "rental" | "stay"; title: string; action: "fixed" | "topped-up" | "added"; set: string; added: number; removed: number; county?: string | null; price?: number };
export type SeedResult = {
  changes: Change[];
  users: string[];
  phones: string[];
  favourites: number;
  stayFavourites: number;
  alerts: number;
  packages: number;
  methods: number;
  ownerUntouched: string[];
};

// ---------------------------------------------------------------------------------------------- seed
export async function seedDemoPhotos(prisma: PrismaClient, log: (s: string) => void = () => {}): Promise<SeedResult> {
  const m = loadManifest();
  const rentalKeys = Object.keys(m.rentals);
  const stayKeys = Object.keys(m.stays);
  const rentalUse = new Map<string, number>();
  const stayUse = new Map<string, number>();
  const demoHashes = illustrationHashes();
  const standIns = new Set([sha256(generatedPng())]);
  const res: SeedResult = { changes: [], users: [], phones: [], favourites: 0, stayFavourites: 0, alerts: 0, packages: 0, methods: 0, ownerUntouched: [] };

  // -- 1. demo listers, their package and payment details (no change when they exist)
  const listerIds: Record<string, string> = {};
  let plan = await prisma.subscriptionPlan.findUnique({ where: { name: DEMO_PLAN } });
  if (!plan) {
    plan = await prisma.subscriptionPlan.create({
      data: { name: DEMO_PLAN, price: 1, durationInDays: 90, scope: "MIXED", totalListings: 10, featuredListings: 3, stayListings: 10, stayFeatured: 2, isActive: false },
    });
    res.packages++;
  }
  for (const l of DEMO_LISTERS) {
    let u = await prisma.user.findUnique({ where: { email: l.email }, select: { id: true, phone: true } });
    if (!u) {
      const phoneTaken = await prisma.user.findUnique({ where: { phone: l.phone }, select: { id: true } });
      const password = await bcrypt.hash(crypto.randomBytes(18).toString("base64url"), 10); // never printed or stored elsewhere
      u = await prisma.user.create({
        data: { name: l.name, email: l.email, password, role: "LISTER", emailVerified: true, emailVerifiedAt: new Date(), phone: phoneTaken ? null : normaliseKenyanMsisdn(l.phone) },
        select: { id: true, phone: true },
      });
      res.users.push(l.email);
    }
    listerIds[l.key] = u.id;
    const sub = await prisma.subscription.findFirst({ where: { userId: u.id, planId: plan.id, isActive: true, expiresAt: { gt: new Date() } } });
    if (!sub) {
      await prisma.subscription.create({
        data: { userId: u.id, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + 90 * 86_400_000), remainingListings: 10, remainingFeatured: 3, remainingStayListings: 10, remainingStayFeatured: 2, isActive: true },
      });
      res.packages++;
    }
    if (!(await prisma.hostPaymentMethod.findFirst({ where: { hostId: u.id, label: l.method.label ?? undefined } }))) {
      await createMethod(u.id, l.method);
      res.methods++;
    }
  }

  // -- 2. phones: owners of published listings without one get the demo number (unique, so at most one account)
  const owners = await prisma.user.findMany({
    where: { phone: null, OR: [{ properties: { some: { status: ListingStatus.PUBLISHED } } }, { stayListings: { some: { status: StayStatus.PUBLISHED } } }] },
    select: { id: true, email: true },
  });
  for (const o of owners) {
    const n = normaliseKenyanMsisdn(DEMO_SHARED_PHONE)!;
    if (await prisma.user.findUnique({ where: { phone: n }, select: { id: true } })) {
      log(`[demo-photos] ${o.email}: no phone, and the demo number is already used by another account (phones are unique); left without a phone`);
      continue;
    }
    await prisma.user.update({ where: { id: o.id }, data: { phone: n } });
    res.phones.push(o.email);
  }

  // -- 3. existing published rentals: replace illustrations / missing files; top up real ones to 5
  const amenityRows = await prisma.amenity.findMany({ select: { id: true, name: true } });
  const rentals = await prisma.property.findMany({ where: { status: ListingStatus.PUBLISHED }, include: { images: true, units: true }, orderBy: { title: "asc" } });
  const pendingTopUps: (() => Promise<void>)[] = [];
  for (const p of rentals) {
    const bad = p.images.filter((i) => isDemoIllustration(readUpload(i.url), demoHashes, standIns));
    const good = p.images.length - bad.length;
    if (!bad.length && good >= MIN_PHOTOS) continue;
    const type = p.units[0]?.type ?? "Apartment";
    const run = async () => {
      const set = pickRentalSet(type, rentalKeys, rentalUse);
      const ids = good === 0 ? m.rentals[set] : m.rentals[set].slice(0, Math.max(0, MIN_PHOTOS - good));
      const bufs = await Promise.all(ids.map((id) => photo(m, id)));
      await prisma.$transaction(async (tx) => {
        for (const b of bad) await tx.image.delete({ where: { id: b.id } });
        await writeRentalPhotos(tx, p.id, bufs);
      });
      for (const b of bad) {
        const abs = uploadFilePath(b.url, uploadsRoot());
        if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
      }
      res.changes.push({ kind: "rental", title: p.title, action: good === 0 ? "fixed" : "topped-up", set, added: bufs.length, removed: bad.length, county: p.county, price: p.units[0]?.rent });
    };
    if (good === 0) await run();
    else {
      res.ownerUntouched.push(`${p.title} (${good} real photos kept)`);
      pendingTopUps.push(run); // real photos: only topped up, after the replacements and new listings
    }
  }

  // -- 4. existing published stays: same rule (StayPhoto through addPhoto / removePhoto / reorderPhotos)
  const stays = await prisma.stayListing.findMany({ where: { status: StayStatus.PUBLISHED }, include: { photos: { orderBy: { position: "asc" } } }, orderBy: { title: "asc" } });
  for (const s of stays) {
    const bad = s.photos.filter((ph) => isDemoIllustration(readUpload(ph.url), demoHashes, standIns));
    const good = s.photos.filter((ph) => !bad.includes(ph));
    if (!bad.length && good.length >= MIN_PHOTOS) continue;
    const run = async () => {
      const set = pickStaySet(s, stayKeys, stayUse);
      const ids = good.length === 0 ? m.stays[set] : m.stays[set].slice(0, Math.max(0, MIN_PHOTOS - good.length));
      const added: string[] = [];
      for (const [i, id] of ids.entries()) {
        const p = await addPhoto(s.hostId, s.id, { buffer: await photo(m, id) }, `${s.title} — photo ${good.length + i + 1}`);
        added.push(p.id);
      }
      for (const b of bad) await removePhoto(s.hostId, s.id, b.id);
      await reorderPhotos(s.hostId, s.id, [...good.map((g) => g.id), ...added]); // a real cover stays first; else the set's cover
      res.changes.push({ kind: "stay", title: s.title, action: good.length === 0 ? "fixed" : "topped-up", set, added: added.length, removed: bad.length, county: s.county, price: s.nightlyPriceKes });
    };
    if (good.length === 0) await run();
    else {
      res.ownerUntouched.push(`${s.title} (${good.length} real photos kept)`);
      pendingTopUps.push(run);
    }
  }

  // -- 5. new rentals (created and published through the normal services and allowance rules)
  for (const r of NEW_RENTALS) {
    const lister = listerIds[r.lister];
    if (await prisma.property.findFirst({ where: { listerId: lister, title: r.title, status: { not: ListingStatus.ARCHIVED } }, select: { id: true } })) continue;
    const set = pickRentalSet(r.unit.type, rentalKeys, rentalUse);
    const bufs = await Promise.all(m.rentals[set].map((id) => photo(m, id)));
    await assertListerHasPhone(prisma, lister);
    await prisma.$transaction(async (tx) => {
      const p = await tx.property.create({
        data: {
          title: r.title, description: r.description, location: `${r.area}, ${r.county}`, county: r.county, constituency: r.constituency, ward: r.ward, area: r.area, listerId: lister,
          units: { create: [{ ...r.unit, count: r.unit.available, rented: 0, status: "AVAILABLE" }] },
          amenities: { create: amenityRows.filter((a) => r.amenities.includes(a.name)).map((a) => ({ amenityId: a.id })) },
        },
      });
      await writeRentalPhotos(tx, p.id, bufs);
      await publishInTx(tx, lister, p.id, (row) => assertPublishable(row));
      if (r.featured) await featureInTx(tx, lister, p.id);
    });
    res.changes.push({ kind: "rental", title: r.title, action: "added", set, added: bufs.length, removed: 0, county: r.county, price: r.unit.rent });
  }

  // -- 6. new stays
  for (const s of NEW_STAYS) {
    const host = listerIds[s.lister];
    if (await prisma.stayListing.findFirst({ where: { hostId: host, title: s.title, status: { not: StayStatus.ARCHIVED } }, select: { id: true } })) continue;
    const set = pickStaySet(s, stayKeys, stayUse);
    const { lister: _l, ...input } = s;
    void _l;
    const created = await createStay(host, input);
    for (const [i, id] of m.stays[set].entries()) await addPhoto(host, created.id, { buffer: await photo(m, id) }, `${s.title} — photo ${i + 1}`);
    await publishStay(host, created.id);
    res.changes.push({ kind: "stay", title: s.title, action: "added", set, added: m.stays[set].length, removed: 0, county: s.county, price: s.nightlyPriceKes });
  }

  // -- 6b. demo stays whose photos came from a shared set before a dedicated set existed (W7j follow-up):
  // replace all their photos with the dedicated set; matched by the cover's content hash, so a re-run does nothing.
  for (const [title, set] of Object.entries(DEDICATED_STAY_SETS)) {
    const s = await prisma.stayListing.findFirst({ where: { title, hostId: { in: Object.values(listerIds) }, status: StayStatus.PUBLISHED }, include: { photos: { orderBy: { position: "asc" } } } });
    if (!s || !m.stays[set]) continue;
    stayUse.set(set, (stayUse.get(set) ?? 0) + 1);
    const cover = await photo(m, m.stays[set][0]);
    const current = s.photos[0] ? readUpload(s.photos[0].url) : null;
    if (current && sha256(current) === sha256(cover)) continue;
    const added: string[] = [];
    for (const [i, id] of m.stays[set].entries()) added.push((await addPhoto(s.hostId, s.id, { buffer: await photo(m, id) }, `${s.title} — photo ${i + 1}`)).id);
    for (const old of s.photos) await removePhoto(s.hostId, s.id, old.id);
    await reorderPhotos(s.hostId, s.id, added);
    res.changes.push({ kind: "stay", title: s.title, action: "fixed", set, added: added.length, removed: s.photos.length, county: s.county, price: s.nightlyPriceKes });
  }

  // -- 7. top-ups of listings with real photos (take sets only after the replacements and new listings)
  for (const run of pendingTopUps) await run();

  // -- 8. the UAT renter's dashboard: 3 saved rentals, 3 saved stays, 2 confirmed alerts (favourites only)
  const renter = await prisma.user.findUnique({ where: { email: uatEmail("RENTER") }, select: { id: true, email: true } });
  if (renter) {
    const demoOwnerIds = Object.values(listerIds);
    const favCount = await prisma.favorite.count({ where: { userId: renter.id } });
    if (favCount < 3) {
      const picks = await prisma.property.findMany({ where: { status: ListingStatus.PUBLISHED, listerId: { in: demoOwnerIds }, favorites: { none: { userId: renter.id } } }, orderBy: { title: "asc" }, take: 3 - favCount, select: { id: true } });
      for (const p of picks) await prisma.favorite.create({ data: { userId: renter.id, propertyId: p.id } });
      res.favourites = picks.length;
    }
    const stayFavCount = await prisma.stayFavorite.count({ where: { userId: renter.id } });
    if (stayFavCount < 3) {
      const picks = await prisma.stayListing.findMany({ where: { status: StayStatus.PUBLISHED, hostId: { in: demoOwnerIds }, favoritedBy: { none: { userId: renter.id } } }, orderBy: { title: "asc" }, take: 3 - stayFavCount, select: { id: true } });
      for (const p of picks) await prisma.stayFavorite.create({ data: { userId: renter.id, stayId: p.id } });
      res.stayFavourites = picks.length;
    }
    for (const a of [
      { location: "Kilimani", minPrice: 40000, maxPrice: 80000, propertyType: "Apartment" },
      { location: "Nyali", minPrice: 20000, maxPrice: 45000, propertyType: "Apartment" },
    ]) {
      const on = await prisma.alert.count({ where: { userId: renter.id, confirmedAt: { not: null }, unsubscribedAt: null } });
      if (on >= 2) break;
      if (await prisma.alert.findFirst({ where: { userId: renter.id, location: a.location, confirmedAt: { not: null }, unsubscribedAt: null } })) continue;
      await prisma.alert.create({ data: { ...a, email: renter.email, userId: renter.id, confirmedAt: new Date(), unsubscribeToken: crypto.randomBytes(24).toString("hex") } });
      res.alerts++;
    }
  }
  return res;
}

async function writeRentalPhotos(tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0], propertyId: string, bufs: Buffer[]) {
  const dir = path.join(uploadsRoot(), "properties", propertyId);
  fs.mkdirSync(dir, { recursive: true });
  for (const buf of bufs) {
    const type = acceptedType(buf, IMAGE_TYPES);
    if (!type) throw new Error("not an image");
    const name = crypto.randomBytes(10).toString("hex") + type.ext;
    fs.writeFileSync(path.join(dir, name), buf);
    await tx.image.create({ data: { propertyId, url: `/uploads/properties/${propertyId}/${name}` } });
  }
}
