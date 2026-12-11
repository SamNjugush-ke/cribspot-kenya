// W1-17 (H-022): CORS rejections are a 403 envelope, never 500; CORS_EXTRA_ORIGINS is non-production only.
import { afterAll, describe, expect, it } from "vitest";
import express from "express";
import cors from "cors";
import request from "supertest";
import { createApp } from "../src/app";
import { parseEnv, ConfigError } from "../src/config/env";
import { allowedWebOrigins, corsOptions, parseOriginList } from "../src/lib/http/cors";
import { errorHandler } from "../src/lib/http/errors";
import { requestId } from "../src/lib/http/requestId";
import prisma from "../src/utils/prisma";

const TUNNEL = "https://example-tunnel.ngrok-free.dev";
const SECRET = "s".repeat(40);

/** A minimal app with the real CORS options and error handler. */
function appWith(cfg: { NODE_ENV: "development" | "production" | "test"; CORS_EXTRA_ORIGINS?: string }) {
  const a = express();
  a.use(requestId);
  a.use(cors(corsOptions(cfg)));
  a.get("/ping", (_req, res) => res.json({ ok: true }));
  a.use(errorHandler);
  return a;
}

afterAll(async () => {
  await prisma.$disconnect();
});

describe("CORS rejection on the real app", () => {
  const app = createApp();

  it("a disallowed origin gets 403 CORS_ORIGIN_DENIED (envelope with requestId), not 500", async () => {
    const res = await request(app).get("/api/health").set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("CORS_ORIGIN_DENIED");
    expect(typeof res.body.error.requestId).toBe("string");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("the local web origin and origin-less requests still work", async () => {
    const ok = await request(app).get("/api/health").set("Origin", "http://localhost:3000");
    expect(ok.status).toBe(200);
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect((await request(app).get("/api/health")).status).toBe(200);
  });
});

describe("CORS_EXTRA_ORIGINS", () => {
  it("is allowed outside production", async () => {
    expect(allowedWebOrigins({ NODE_ENV: "development", CORS_EXTRA_ORIGINS: TUNNEL })).toContain(TUNNEL);
    const res = await request(appWith({ NODE_ENV: "development", CORS_EXTRA_ORIGINS: TUNNEL })).get("/ping").set("Origin", TUNNEL);
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe(TUNNEL);
  });

  it("is ignored when NODE_ENV=production", async () => {
    expect(allowedWebOrigins({ NODE_ENV: "production", CORS_EXTRA_ORIGINS: TUNNEL })).not.toContain(TUNNEL);
    expect(allowedWebOrigins({ NODE_ENV: "production", CORS_EXTRA_ORIGINS: TUNNEL })).not.toContain("http://localhost:3000");
    const res = await request(appWith({ NODE_ENV: "production", CORS_EXTRA_ORIGINS: TUNNEL })).get("/ping").set("Origin", TUNNEL);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("CORS_ORIGIN_DENIED");
    const prod = await request(appWith({ NODE_ENV: "production", CORS_EXTRA_ORIGINS: TUNNEL }))
      .get("/ping")
      .set("Origin", "https://cribspot.co.ke");
    expect(prod.status).toBe(200);
  });

  it("config: outside production only exact origins are accepted", () => {
    const base = { DATABASE_URL: "postgresql://u:p@localhost:5432/x_test", JWT_SECRET: SECRET };
    expect(() => parseEnv({ ...base, NODE_ENV: "development", CORS_EXTRA_ORIGINS: `${TUNNEL}/path` })).toThrow(ConfigError);
    expect(() => parseEnv({ ...base, NODE_ENV: "development", CORS_EXTRA_ORIGINS: `${TUNNEL}, http://localhost:3001` })).not.toThrow();
    expect(parseOriginList(`${TUNNEL}, not a url, https://x.test/`)).toEqual({ origins: [TUNNEL], invalid: ["not a url", "https://x.test/"] });
  });
});
