// T-059 (R-M23, local part): listing photos of 2–8 MB upload through the backend; only nginx's
// default 1 MB body limit (production, P-05) stands in the way. Files go to UPLOADS_DIR (.test-uploads).
import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { uploadsRoot } from "../src/lib/files/fileType";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const MB = 1024 * 1024;
/** A JPEG of the given size: real JPEG start-of-image and APP0 header, padded body, end-of-image. */
const jpeg = (bytes: number) => {
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const tail = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([head, Buffer.alloc(bytes - head.length - tail.length, 0x11), tail]);
};

let auth: string;
let propertyId: string;

beforeEach(async () => {
  await truncateAll();
  const u = await prisma.user.create({ data: { name: "L", email: "l@big.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" } });
  auth = `Bearer ${generateToken({ id: u.id, role: "LISTER" })}`;
  propertyId = (await prisma.property.create({ data: { title: "Big photos", location: "Kilimani", description: "d", listerId: u.id } })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("large listing photos (T-059)", () => {
  it.each([2, 5, 8])("a %d MB JPEG uploads (201) and is stored whole", async (size) => {
    const file = jpeg(size * MB);
    const r = await request(app).post(`/api/properties/${propertyId}/images`).set("Authorization", auth).attach("file", file, `photo-${size}mb.jpg`);
    expect(r.status).toBe(201);
    const url: string = r.body.url ?? r.body.image?.url ?? r.body.images?.[0]?.url;
    expect(url).toMatch(/^\/uploads\/properties\/.+\.jpg$/);
    const stored = path.join(uploadsRoot(), url.replace(/^\/uploads\//, ""));
    expect(fs.statSync(stored).size).toBe(file.length);
  }, 60_000);

  it("over the 10 MB limit → 413 FILE_TOO_LARGE (not a 500), nothing stored", async () => {
    const r = await request(app).post(`/api/properties/${propertyId}/images`).set("Authorization", auth).attach("file", jpeg(11 * MB), "huge.jpg");
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe("FILE_TOO_LARGE");
    expect(await prisma.image.count({ where: { propertyId } })).toBe(0);
  }, 60_000);
});
