// T-022 (R-C3): uploads lockdown. Files are written under UPLOADS_DIR (.test-uploads), never backend/uploads.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { uploadsRoot } from "../src/lib/files/fileType";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const ROOT = uploadsRoot();
const BLOG = path.join(ROOT, "blogs");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);
const HTML = Buffer.from("<html><script>alert(document.cookie)</script></html>");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n");

async function userWith(role: Role) {
  const u = await prisma.user.create({
    data: { name: role, email: `${role.toLowerCase()}@up.cribspot.test`, password: await bcrypt.hash("x".repeat(12), 4), role },
  });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: u.role })}` };
}

let editor: { id: string; auth: string };
let lister: { id: string; auth: string };

beforeEach(async () => {
  await truncateAll();
  editor = await userWith("EDITOR");
  lister = await userWith("LISTER");
});

afterAll(async () => {
  fs.rmSync(ROOT, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("test isolation", () => {
  it("uses the test uploads folder, not backend/uploads", () => {
    expect(path.basename(ROOT)).toBe(".test-uploads");
  });
});

describe("CMS media endpoints", () => {
  it("rejects a traversal dir (dir=../..) with 400 on list and upload", async () => {
    const list = await request(app).get("/api/uploads").query({ dir: "../.." }).set("Authorization", editor.auth);
    expect(list.status).toBe(400);
    const up = await request(app).post("/api/uploads?dir=../..").set("Authorization", editor.auth).attach("file", PNG, "a.png");
    expect(up.status).toBe(400);
  });

  it("rejects HTML renamed .png with 415 and writes nothing", async () => {
    const before = fs.existsSync(BLOG) ? fs.readdirSync(BLOG).length : 0;
    const res = await request(app).post("/api/uploads?dir=blog").set("Authorization", editor.auth).attach("file", HTML, {
      filename: "photo.png",
      contentType: "image/png",
    });
    expect(res.status).toBe(415);
    expect(fs.existsSync(BLOG) ? fs.readdirSync(BLOG).length : 0).toBe(before);
  });

  it("stores a real image under a server-chosen name and extension", async () => {
    const res = await request(app).post("/api/uploads?dir=blog").set("Authorization", editor.auth).attach("file", PNG, {
      filename: "evil.html",
      contentType: "text/html",
    });
    expect(res.status).toBe(201);
    expect(res.body.filename).toMatch(/^[0-9a-f]{20}\.png$/);
    expect(res.body.mimeType).toBe("image/png");
    expect(res.body.url).toMatch(/\/uploads\/blogs\/[0-9a-f]{20}\.png$/);
    expect(fs.existsSync(path.join(BLOG, res.body.filename))).toBe(true);
  });

  it("is editors-only: a lister cannot list, upload or delete CMS media (403)", async () => {
    const up = await request(app).post("/api/uploads?dir=blog").set("Authorization", editor.auth).attach("file", PNG, "a.png");
    const abs = path.join(BLOG, up.body.filename);
    expect((await request(app).get("/api/uploads").query({ dir: "blog" }).set("Authorization", lister.auth)).status).toBe(403);
    expect((await request(app).post("/api/uploads?dir=blog").set("Authorization", lister.auth).attach("file", PNG, "b.png")).status).toBe(403);
    const del = await request(app).delete("/api/uploads").query({ path: abs }).set("Authorization", lister.auth);
    expect(del.status).toBe(403);
    expect(fs.existsSync(abs)).toBe(true);
    expect((await request(app).get("/api/uploads/misc")).status).toBe(401);
  });

  it("lets an editor delete a CMS file by the path the list returned", async () => {
    const up = await request(app).post("/api/uploads?dir=blog").set("Authorization", editor.auth).attach("file", PNG, "a.png");
    const list = await request(app).get("/api/uploads").query({ dir: "blog" }).set("Authorization", editor.auth);
    const item = list.body.files.find((f: { filename: string }) => f.filename === up.body.filename);
    const del = await request(app).delete("/api/uploads").query({ path: item.path }).set("Authorization", editor.auth);
    expect(del.status).toBe(200);
    expect(fs.existsSync(item.path)).toBe(false);
  });

  it("rejects paths outside the CMS folders with 400 (absolute, relative traversal, sibling prefix, other upload folders)", async () => {
    fs.mkdirSync(path.join(ROOT, "properties", "p1"), { recursive: true });
    const listingImage = path.join(ROOT, "properties", "p1", "x.png");
    fs.writeFileSync(listingImage, PNG);
    const sibling = `${BLOG}-evil`;
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, "y.png"), PNG);

    // Throwaway sentinel outside the uploads root (never a real project file: if the guard
    // is broken, the binding proof deletes only this sentinel).
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "cribspot-outside-"));
    const outside = path.join(outsideDir, "sentinel.txt");
    fs.writeFileSync(outside, "keep");

    for (const p of [
      outside, // absolute path outside the uploads root
      "../properties/p1/x.png", // relative traversal out of the CMS folder
      path.join(sibling, "y.png"), // sibling folder sharing the prefix
      listingImage, // another upload folder (absolute)
    ]) {
      const res = await request(app).delete("/api/uploads").query({ path: p }).set("Authorization", editor.auth);
      expect(res.status, p).toBe(400);
    }
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(listingImage)).toBe(true);
    expect(fs.existsSync(path.join(sibling, "y.png"))).toBe(true);
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  it("checks content on the editor-image and blog-image endpoints too", async () => {
    const a = await request(app).post("/api/uploads/editor-image").set("Authorization", editor.auth).attach("file", HTML, "x.png");
    expect(a.status).toBe(415);
    const b = await request(app).post("/api/uploads/blog-image").set("Authorization", editor.auth).attach("file", HTML, "x.jpg");
    expect(b.status).toBe(415);
    const c = await request(app).post("/api/uploads/editor-image").set("Authorization", editor.auth).attach("file", PNG, "x.png");
    expect(c.status).toBe(200);
    expect(c.body.success).toBe(1);
  });
});

describe("listing images and support attachments", () => {
  async function ownProperty() {
    return prisma.property.create({
      data: { title: "T", location: "L", description: "D", listerId: lister.id },
    });
  }

  it("property image: HTML disguised as an image → 415; a real image → 201 with a server-chosen .png name", async () => {
    const prop = await ownProperty();
    const bad = await request(app).post(`/api/properties/${prop.id}/images`).set("Authorization", lister.auth).attach("file", HTML, "x.jpg");
    expect(bad.status).toBe(415);
    const good = await request(app).post(`/api/properties/${prop.id}/images`).set("Authorization", lister.auth).attach("file", PNG, "x.svg");
    expect(good.status).toBe(201);
    expect(good.body.url).toMatch(new RegExp(`/uploads/properties/${prop.id}/[0-9a-f]{20}\\.png$`));
  });

  it("support ticket: an HTML attachment → 415 and no ticket; a PDF is accepted", async () => {
    const bad = await request(app)
      .post("/api/support/tickets")
      .set("Authorization", lister.auth)
      .field("message", "Help please")
      .attach("file", HTML, "invoice.pdf");
    expect(bad.status).toBe(415);
    expect(await prisma.supportTicket.count()).toBe(0);

    const ok = await request(app)
      .post("/api/support/tickets")
      .set("Authorization", lister.auth)
      .field("message", "Help please")
      .attach("file", PDF, "invoice.pdf");
    expect(ok.status).toBeLessThan(300);
    const att = await prisma.supportAttachment.findFirstOrThrow();
    expect(att.url).toMatch(/\.pdf$/);
    expect(att.mime).toBe("application/pdf");
  });
});
