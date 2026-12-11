// T-022b (R-M24, R-L17): relative upload URLs, read-side normalisation, self permissions.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import path from "path";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { ownOriginPattern, relativizeUploads, uploadFilePath } from "../src/lib/http/uploadUrls";
import { uploadsRoot } from "../src/lib/files/fileType";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("relativizeUploads", () => {
  it("makes own-origin upload URLs relative, leaves other sites and non-upload URLs alone", () => {
    const p = ownOriginPattern("https://staging-api.example.org");
    expect(relativizeUploads("http://localhost:4000/uploads/properties/a.png", p)).toBe("/uploads/properties/a.png");
    expect(relativizeUploads("http://127.0.0.1:4100/uploads/a.png", p)).toBe("/uploads/a.png");
    expect(relativizeUploads("https://api.cribspot.co.ke/uploads/blogs/b.webp", p)).toBe("/uploads/blogs/b.webp");
    expect(relativizeUploads("https://staging-api.example.org/uploads/c.png", p)).toBe("/uploads/c.png");
    expect(relativizeUploads("https://example.com/uploads/x.png", p)).toBe("https://example.com/uploads/x.png");
    expect(relativizeUploads("https://res.cloudinary.com/demo/image/upload/x.png", p)).toBe("https://res.cloudinary.com/demo/image/upload/x.png");
    expect(relativizeUploads('<p><img src="http://localhost:4000/uploads/blogs/a.png"></p>', p)).toBe('<p><img src="/uploads/blogs/a.png"></p>');
    const d = new Date();
    expect(relativizeUploads({ when: d, list: ["http://localhost:4000/uploads/z.png"] }, p)).toEqual({ when: d, list: ["/uploads/z.png"] });
  });

  it("uploadFilePath stays inside the uploads root", () => {
    const root = uploadsRoot();
    expect(uploadFilePath("/uploads/properties/p/a.png", root)).toBe(path.join(root, "properties", "p", "a.png"));
    expect(uploadFilePath("http://localhost:4000/uploads/blogs/x.png", root)).toBe(path.join(root, "blogs", "x.png"));
    expect(uploadFilePath("/uploads/../../package.json", root)).toBeNull();
    expect(uploadFilePath("https://example.com/uploads/x.png", root)).toBeNull();
  });
});

describe("API", () => {
  async function lister() {
    const u = await prisma.user.create({ data: { name: "L", email: "l@uu.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" } });
    return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: "LISTER" })}` };
  }

  it("a stored absolute URL is served relative (the database is not changed)", async () => {
    const l = await lister();
    const prop = await prisma.property.create({
      data: { title: "T", location: "L", description: "D", listerId: l.id, status: "PUBLISHED", images: { create: [{ url: "http://localhost:4000/uploads/properties/old/a.png" }] } },
    });
    const r = await request(app).get(`/api/properties/${prop.id}`);
    expect(r.body.images[0].url).toBe("/uploads/properties/old/a.png");
    expect((await prisma.image.findFirstOrThrow()).url).toBe("http://localhost:4000/uploads/properties/old/a.png");
  });

  it("a new listing photo is stored with a relative URL", async () => {
    const l = await lister();
    const prop = await prisma.property.create({ data: { title: "T", location: "L", description: "D", listerId: l.id } });
    const r = await request(app).post(`/api/properties/${prop.id}/images`).set("Authorization", l.auth).set("X-Forwarded-For", "10.4.0.1").attach("file", PNG, "a.png");
    expect(r.status).toBe(201);
    expect((await prisma.image.findFirstOrThrow()).url).toMatch(/^\/uploads\/properties\/[^/]+\/[0-9a-f]{20}\.png$/);
  });

  it("GET /api/auth/me/permissions: a lister gets their own permissions (no admin endpoint needed)", async () => {
    const l = await lister();
    const r = await request(app).get("/api/auth/me/permissions").set("Authorization", l.auth);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ role: "LISTER", all: false });
    expect(r.body.permissions).toContain("CRUD_OWN_LISTINGS");
    expect((await request(app).get(`/api/admin/rbac/effective/${l.id}`).set("Authorization", l.auth)).status).toBe(403);
    expect((await request(app).get("/api/auth/me/permissions")).status).toBe(401);
  });
});
