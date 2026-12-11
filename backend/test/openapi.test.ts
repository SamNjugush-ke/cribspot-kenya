import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import prisma from "../src/utils/prisma";
import { generateOpenApiDocument } from "../src/lib/openapi/document";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/auth/login validation (pilot)", () => {
  const app = createApp();
  const existingShape = { message: "email and password are required" };

  it.each([
    ["empty object", {}],
    ["email only", { email: "a@b.test" }],
    ["password only", { password: "x" }],
    ["empty strings", { email: "", password: "" }],
    ["non-string email", { email: 123, password: "x" }],
  ])("rejects %s with the existing 400 body", async (_name, body) => {
    const res = await request(app).post("/api/auth/login").send(body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual(existingShape);
  });

  it("lets a well-formed body through to the controller (unknown user → 401, unchanged)", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@unknown.test", password: "whatever-password", extra: "ignored" });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: "Invalid credentials" });
  });
});

describe("OpenAPI document", () => {
  const doc = generateOpenApiDocument() as any;

  it("documents the pilot operations with request and response schemas", () => {
    expect(doc.openapi).toBe("3.1.0");
    // The pilot operations stay documented (coverage grows step by step; T-039e checks all routes).
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining([
      "/api/auth/login",
      "/api/auth/me",
      "/api/health",
      "/api/payments/lnm-callback",
      "/api/payments/mpesa/callback",
      "/api/payments/mpesa/callback/{token}",
      "/api/subscriptions/me",
      "/api/subscriptions/usage",
    ]));
    expect(doc.paths["/api/subscriptions"]).toBeUndefined(); // removed (R-C1)
    expect(doc.paths["/api/auth/login"].post.requestBody.content["application/json"].schema).toBeDefined();
    for (const [p, m] of [["/api/health", "get"], ["/api/auth/login", "post"], ["/api/auth/me", "get"]]) {
      expect(doc.paths[p][m].responses["200"].content["application/json"].schema).toBeDefined();
    }
    expect(doc.paths["/api/auth/me"].get.security).toEqual([{ bearerAuth: [] }]);
    expect(doc.servers).toBeUndefined(); // injected at serve time only
  });
});

describe("/docs exposure (E-5)", () => {
  it("is served outside production, with servers injected", async () => {
    const res = await request(createApp()).get("/docs/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.servers?.[0]?.url).toBeTruthy();
    expect(Object.keys(res.body.paths)).toContain("/api/auth/login");
  });

  it("is hidden in production unless DOCS_PUBLIC=true", async () => {
    const saved = { NODE_ENV: env.NODE_ENV, DOCS_PUBLIC: env.DOCS_PUBLIC };
    try {
      env.NODE_ENV = "production";
      env.DOCS_PUBLIC = undefined;
      expect((await request(createApp()).get("/docs/openapi.json")).status).toBe(404);
      env.DOCS_PUBLIC = "true";
      expect((await request(createApp()).get("/docs/openapi.json")).status).toBe(200);
    } finally {
      env.NODE_ENV = saved.NODE_ENV;
      env.DOCS_PUBLIC = saved.DOCS_PUBLIC;
    }
  });
});
