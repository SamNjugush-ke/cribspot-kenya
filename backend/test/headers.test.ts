import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import request from "supertest";
import { createApp } from "../src/app";
import prisma from "../src/utils/prisma";

// A throwaway uploads directory: the real backend/uploads is never touched.
let uploadsDir: string;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "cribspot-uploads-"));
  fs.mkdirSync(path.join(uploadsDir, "properties"), { recursive: true });
  // 1x1 PNG
  fs.writeFileSync(
    path.join(uploadsDir, "properties", "pixel.png"),
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
  );
  fs.writeFileSync(path.join(uploadsDir, "evil.html"), "<script>alert(1)</script>");
  fs.writeFileSync(path.join(uploadsDir, "doc.pdf"), "%PDF-1.4\n%fake\n");
  app = createApp({ uploadsDir });
});

afterAll(async () => {
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("API security headers (T-013)", () => {
  it("sets a deny-all CSP, nosniff and frame protection on API responses, without x-powered-by", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    const csp = res.headers["content-security-policy"];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-site");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("does not send HSTS outside production", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["strict-transport-security"]).toBeUndefined();
  });

  it("lets Swagger UI load its own assets on /docs", async () => {
    const res = await request(app).get("/docs/");
    expect(res.status).toBe(200);
    const csp = res.headers["content-security-policy"];
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });
});

describe("/uploads headers (T-013)", () => {
  it("serves images inline, loadable from the web origin, with a locked-down CSP", async () => {
    const res = await request(app).get("/uploads/properties/pixel.png");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["content-disposition"]).toBeUndefined();
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(res.headers["cache-control"]).toBe("public, max-age=2592000"); // W7-2
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
  });

  it("serves HTML as a download, never rendered", async () => {
    const res = await request(app).get("/uploads/evil.html");
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toBe("attachment");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
  });

  it("serves other non-image files (PDF) as downloads", async () => {
    const res = await request(app).get("/uploads/doc.pdf");
    expect(res.headers["content-disposition"]).toBe("attachment");
  });
});
