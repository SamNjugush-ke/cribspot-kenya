import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { Writable } from "stream";
import { createApp } from "../src/app";
import prisma from "../src/utils/prisma";
import { requestId } from "../src/lib/http/requestId";
import { DomainError, errorHandler } from "../src/lib/http/errors";
import { createLogger } from "../src/lib/logger";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A minimal app with the real middleware, plus routes that fail on purpose. */
function failingApp() {
  const app = express();
  app.use(requestId);
  app.get("/boom", () => {
    throw new Error("internal detail: connection string and stack");
  });
  app.get("/domain", () => {
    throw new DomainError("STATE_CHANGED", 409, "The item changed; reload and try again.", { field: "status" });
  });
  app.use(errorHandler);
  return app;
}

describe("request IDs", () => {
  const app = createApp();

  it("echoes a well-formed incoming X-Request-Id", async () => {
    const res = await request(app).get("/health").set("X-Request-Id", "abc-123.DEF");
    expect(res.headers["x-request-id"]).toBe("abc-123.DEF");
  });

  it("generates one when absent", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-request-id"]).toMatch(UUID);
  });

  it("replaces a malformed incoming value", async () => {
    const res = await request(app).get("/health").set("X-Request-Id", "bad id <script>");
    expect(res.headers["x-request-id"]).toMatch(UUID);
  });
});

describe("error envelope (E-7)", () => {
  it("turns an unhandled error into a 500 envelope without internal details", async () => {
    const res = await request(failingApp()).get("/boom").set("X-Request-Id", "req-500");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again.", requestId: "req-500" },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/internal detail|stack|at /);
  });

  it("maps a DomainError to its status, code and details", async () => {
    const res = await request(failingApp()).get("/domain");
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: "STATE_CHANGED", details: { field: "status" } });
    expect(res.body.error.requestId).toMatch(UUID);
  });

  it("returns a 400 envelope for malformed JSON on the real app", async () => {
    const res = await request(createApp())
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
  });
});

describe("/ready", () => {
  const app = createApp();
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("returns 200 when the database answers", async () => {
    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ready: true });
  });

  it("returns 503 when the database query fails", async () => {
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("pool is broken"));
    const res = await request(app).get("/ready");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ready: false });
  });
});

describe("log redaction", () => {
  function capture() {
    const lines: string[] = [];
    const dest = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const log = createLogger(dest as never);
    log.level = "info";
    return { log, lines };
  }

  it("redacts secrets and personal data at several depths", () => {
    const { log, lines } = capture();
    log.info(
      {
        password: "hunter2-secret",
        token: "tok-abc",
        headers: { authorization: "Bearer eyJsecret" },
        user: { email: "person@example.com", phone: "254700000001" },
        callback: { meta: { MpesaReceiptNumber: "QWE123RTY", PhoneNumber: "254700000002" } },
      },
      "test"
    );
    const out = lines.join("");
    for (const secret of ["hunter2-secret", "tok-abc", "eyJsecret", "person@example.com", "254700000001", "QWE123RTY", "254700000002"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('"password":"[Redacted]"');
  });
});
