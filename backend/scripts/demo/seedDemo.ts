// backend/scripts/demo/seedDemo.ts — local demo inventory for screenshots and the Brain's UAT (W4 ruling).
// Six PUBLISHED rentals and four PUBLISHED BnB stays across four counties, owned by the UAT lister, created
// and published through the normal services, so A-46 and the stay quality rules apply and allowances are
// consumed exactly as for a real lister. One host payment method (M-PESA Till) is set for the UAT lister.
// Idempotent (matched by owner + title); `remove` archives them through the normal archive services (D-36).
// Refuses NODE_ENV=production before touching anything. Never used by the application.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import zlib from "zlib";
import type { PrismaClient } from "@prisma/client";
import { ListingStatus, StayStatus } from "@prisma/client";
import { assertNotProduction, uatEmail } from "../uat/seedUat";
import { archiveInTx, publishInTx } from "../../src/modules/allowances/allowance.service";
import { assertPublishable } from "../../src/modules/properties/listingQuality";
import { addPhoto, archiveStay, createStay, publishStay } from "../../src/modules/stays/stay.service";
import { createMethod } from "../../src/modules/stays/paymentMethods";
import { acceptedType, uploadsRoot } from "../../src/lib/files/fileType";

type Rental = {
  title: string;
  county: string;
  constituency: string;
  ward: string;
  area: string;
  description: string;
  amenities: string[];
  units: { type: string; bedrooms: number; bathrooms: number; rent: number; available: number }[];
};

export const DEMO_RENTALS: Rental[] = [
  {
    title: "Two-bedroom apartment near Yaya Centre",
    county: "Nairobi", constituency: "Dagoretti North", ward: "Kilimani", area: "Kilimani",
    description: "Bright two-bedroom apartment on the fourth floor with a lift, a balcony facing the garden, a fitted kitchen and a borehole water supply. Walking distance to Yaya Centre and matatu routes into town.",
    amenities: ["Parking", "Lift", "Balcony", "Backup Generator", "24/7 Security"],
    units: [{ type: "Apartment", bedrooms: 2, bathrooms: 2, rent: 65000, available: 2 }],
  },
  {
    title: "Modern bedsitters in Kahawa West",
    county: "Nairobi", constituency: "Kasarani", ward: "Kahawa West", area: "Kahawa West",
    description: "Clean, newly built bedsitters with tiled floors, a separate kitchenette and a shower. Token electricity, reliable water and a caretaker on site. Five minutes from the Northern Bypass.",
    amenities: ["CCTV", "24/7 Security"],
    units: [{ type: "Bedsitter", bedrooms: 0, bathrooms: 1, rent: 9500, available: 6 }],
  },
  {
    title: "Three-bedroom townhouse in Kileleshwa",
    county: "Nairobi", constituency: "Dagoretti North", ward: "Kileleshwa", area: "Kileleshwa",
    description: "Spacious townhouse in a gated compound with a private garden, a master en-suite, a study, a domestic worker's room and two parking bays. Quiet, leafy street close to schools.",
    amenities: ["Parking", "Garden", "Own Compound", "24/7 Security"],
    units: [{ type: "Townhouse", bedrooms: 3, bathrooms: 3, rent: 150000, available: 1 }],
  },
  {
    title: "One-bedroom apartment in Nyali",
    county: "Mombasa", constituency: "Nyali", ward: "Frere Town", area: "Nyali",
    description: "Airy one-bedroom apartment a short walk from the beach, with a shared swimming pool, a balcony and ceiling fans in every room. Ideal for a professional or a couple.",
    amenities: ["Swimming Pool", "Balcony", "Parking", "24/7 Security"],
    units: [{ type: "Apartment", bedrooms: 1, bathrooms: 1, rent: 38000, available: 1 }],
  },
  {
    title: "Family bungalow in Milimani, Kisumu",
    county: "Kisumu", constituency: "Kisumu Central", ward: "Milimani", area: "Milimani",
    description: "Four-bedroom bungalow on a quarter-acre plot with a mature garden, a borehole, a double garage and a covered veranda. Close to the lakefront and town centre.",
    amenities: ["Parking", "Garden", "Own Compound"],
    units: [{ type: "Bungalow", bedrooms: 4, bathrooms: 3, rent: 85000, available: 1 }],
  },
  {
    title: "Ground-floor shop on Kenyatta Avenue, Nakuru",
    county: "Nakuru", constituency: "Nakuru Town East", ward: "Biashara", area: "Nakuru CBD",
    description: "Street-facing shop with a glass front, a back store and a toilet, on a busy stretch of Kenyatta Avenue. Suitable for retail, a pharmacy or a mobile money agency.",
    amenities: ["CCTV"],
    units: [{ type: "Shop", bedrooms: 0, bathrooms: 1, rent: 45000, available: 1 }],
  },
];

type Stay = Parameters<typeof createStay>[1] & { title: string };
export const DEMO_STAYS: Stay[] = [
  {
    title: "Garden cottage in Karen",
    description: "A quiet one-bedroom cottage in a large garden, with a kitchenette, fast Wi-Fi and a parking spot. Five minutes from Karen shopping centre; the giraffe centre and Ngong Road forest are close by.",
    stayType: "ENTIRE_PLACE", propertyType: "Cottage", bedrooms: 1, beds: 1, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 30,
    nightlyPriceKes: 6500, cancellationPolicy: "MODERATE", checkInTime: "14:00", checkOutTime: "10:00",
    county: "Nairobi", area: "Karen", exactLat: -1.3195, exactLng: 36.7076, estate: "Karen", houseNumber: "Cottage 2",
    checkInDetails: "The caretaker meets you at the gate and hands over the keys.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 1500 }], amenities: ["Parking", "Garden"],
  },
  {
    title: "Ocean-view apartment in Diani",
    description: "A two-bedroom apartment a short walk from Diani beach, with a balcony overlooking the ocean, a shared pool and air conditioning in both bedrooms. Great for a family weekend.",
    stayType: "ENTIRE_PLACE", propertyType: "Apartment", bedrooms: 2, beds: 3, bathrooms: 2, maxGuests: 5, minNights: 2, maxNights: 28,
    nightlyPriceKes: 12000, cancellationPolicy: "FIRM", checkInTime: "14:00", checkOutTime: "10:00",
    county: "Kwale", area: "Diani", exactLat: -4.3166, exactLng: 39.5786, building: "Palm Court", floor: "3", houseNumber: "3B",
    checkInDetails: "Collect the keys from reception; show your booking code.",
    charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 2500 }, { label: "Weekly stay discount", kind: "DISCOUNT", amountKes: 1000 }],
    amenities: ["Swimming Pool", "Balcony", "Parking", "24/7 Security"],
  },
  {
    title: "Private room near Lake Naivasha",
    description: "A private room with its own bathroom in a family home near the lake, breakfast available on request. Close to Hell's Gate and the boat rides at the lakeshore.",
    stayType: "PRIVATE_ROOM", propertyType: "House", bedrooms: 1, beds: 1, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 14,
    nightlyPriceKes: 3500, cancellationPolicy: "FLEXIBLE", checkInTime: "13:00", checkOutTime: "10:00",
    county: "Nakuru", area: "Naivasha", exactLat: -0.7465, exactLng: 36.4127,
    checkInDetails: "Call the host when you reach the Moi South Lake Road junction.",
    charges: [], amenities: ["Garden", "Parking"],
  },
  {
    title: "Bunk bed in a Westlands backpackers' house",
    description: "A bunk in a clean shared dorm for four, with lockers, a shared kitchen, Wi-Fi and a rooftop lounge. Walking distance to Westlands restaurants and the expressway.",
    stayType: "BUNK_BED", propertyType: "Hostel", bedrooms: 1, beds: 4, bathrooms: 2, maxGuests: 1, minNights: 1, maxNights: 30,
    nightlyPriceKes: 1800, cancellationPolicy: "FLEXIBLE", checkInTime: "12:00", checkOutTime: "10:00",
    county: "Nairobi", area: "Westlands", exactLat: -1.2648, exactLng: 36.8027,
    checkInDetails: "Reception is open from 7:00 to 22:00.",
    charges: [], amenities: ["CCTV", "24/7 Security"],
  },
];

export const DEMO_TILL_LABEL = "Demo till";

/** A small valid PNG (a soft brand-blue gradient) for databases without any local photos (tests). */
export function generatedPng(w = 64, h = 48): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 0;
      raw[o + 1] = 74 + Math.round((y / h) * 90);
      raw[o + 2] = 173 + Math.round((x / w) * 60);
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * The demo photos: simple illustrations made for this seed (scripts/demo/photos, committed), never other
 * people's uploads (those can carry third-party watermarks or screenshots). A generated image if missing.
 */
export function photoPool(dir = path.join(__dirname, "photos")): Buffer[] {
  const out: Buffer[] = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).sort()) {
      const buf = fs.readFileSync(path.join(dir, f));
      if (acceptedType(buf, IMAGE_TYPES)) out.push(buf);
    }
  }
  return out.length ? out : [generatedPng()];
}

export type DemoResult = { rentals: { created: number; existing: number }; stays: { created: number; existing: number }; paymentMethod: "created" | "existing" };

async function listerId(prisma: PrismaClient) {
  const u = await prisma.user.findUnique({ where: { email: uatEmail("LISTER") }, select: { id: true } });
  if (!u) throw new Error("[demo] UAT lister missing: run npm run seed:uat first");
  return u.id;
}

export async function seedDemo(opts: { prisma: PrismaClient; nodeEnv: string | undefined; photos?: Buffer[] }): Promise<DemoResult> {
  assertNotProduction(opts.nodeEnv);
  const { prisma } = opts;
  const lister = await listerId(prisma);
  const photos = opts.photos ?? photoPool();
  let pick = 0;
  const nextPhoto = () => photos[pick++ % photos.length];
  const result: DemoResult = { rentals: { created: 0, existing: 0 }, stays: { created: 0, existing: 0 }, paymentMethod: "existing" };

  const amenityRows = await prisma.amenity.findMany({ select: { id: true, name: true } });
  for (const r of DEMO_RENTALS) {
    const found = await prisma.property.findFirst({ where: { listerId: lister, title: r.title, status: { not: ListingStatus.ARCHIVED } }, select: { id: true } });
    if (found) {
      result.rentals.existing++;
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const p = await tx.property.create({
        data: {
          title: r.title, description: r.description, location: `${r.area}, ${r.county}`, county: r.county, constituency: r.constituency, ward: r.ward, area: r.area, listerId: lister,
          units: { create: r.units.map((u) => ({ ...u, count: u.available, rented: 0, status: "AVAILABLE" })) },
          amenities: { create: amenityRows.filter((a) => r.amenities.includes(a.name)).map((a) => ({ amenityId: a.id })) },
        },
      });
      const dir = path.join(uploadsRoot(), "properties", p.id);
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 3; i++) {
        const buf = nextPhoto();
        const name = crypto.randomBytes(10).toString("hex") + acceptedType(buf, IMAGE_TYPES)!.ext;
        fs.writeFileSync(path.join(dir, name), buf);
        await tx.image.create({ data: { propertyId: p.id, url: `/uploads/properties/${p.id}/${name}` } });
      }
      await publishInTx(tx, lister, p.id, (row) => assertPublishable(row));
    });
    result.rentals.created++;
  }

  for (const s of DEMO_STAYS) {
    const found = await prisma.stayListing.findFirst({ where: { hostId: lister, title: s.title, status: { not: StayStatus.ARCHIVED } }, select: { id: true, status: true } });
    if (found) {
      result.stays.existing++;
      continue;
    }
    const created = await createStay(lister, s);
    for (let i = 0; i < 3; i++) await addPhoto(lister, created.id, { buffer: nextPhoto() }, `${s.title} — photo ${i + 1}`);
    await publishStay(lister, created.id);
    result.stays.created++;
  }

  if (!(await prisma.hostPaymentMethod.findFirst({ where: { hostId: lister, label: DEMO_TILL_LABEL } }))) {
    await createMethod(lister, { type: "MPESA_TILL", tillNumber: "5123456", label: DEMO_TILL_LABEL, instructions: "Pay to the till, then enter the M-PESA code on your trip page." });
    result.paymentMethod = "created";
  }
  return result;
}

/** `--remove`: archives the demo listings through the normal archive services; removes the demo till. */
export async function removeDemo(opts: { prisma: PrismaClient; nodeEnv: string | undefined }) {
  assertNotProduction(opts.nodeEnv);
  const { prisma } = opts;
  const lister = await listerId(prisma);
  const rentals = await prisma.property.findMany({ where: { listerId: lister, title: { in: DEMO_RENTALS.map((r) => r.title) }, status: { not: ListingStatus.ARCHIVED } }, select: { id: true } });
  for (const r of rentals) await prisma.$transaction((tx) => archiveInTx(tx, lister, r.id));
  const stays = await prisma.stayListing.findMany({ where: { hostId: lister, title: { in: DEMO_STAYS.map((s) => s.title) }, status: { not: StayStatus.ARCHIVED } }, select: { id: true } });
  let archived = 0;
  let kept = 0; // a stay with a reservation in progress cannot be archived (H-030); it stays as it is
  for (const s of stays) {
    try {
      await archiveStay(lister, s.id);
      archived++;
    } catch {
      kept++;
    }
  }
  const methods = await prisma.hostPaymentMethod.deleteMany({ where: { hostId: lister, label: DEMO_TILL_LABEL } });
  return { rentals: rentals.length, stays: archived, staysKept: kept, paymentMethods: methods.count };
}
