// T-039e (A-41): every mounted route is documented; the route table reads nested routers correctly.
import { afterAll, describe, expect, it } from "vitest";
import express from "express";
import { createApp } from "../src/app";
import { generateOpenApiDocument } from "../src/lib/openapi/document";
import { routeTable } from "../src/lib/openapi/routeTable";
import prisma from "../src/utils/prisma";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("routeTable", () => {
  it("reads nested routers, mount paths, several methods and path parameters", () => {
    const app = express();
    const api = express.Router();
    const admin = express.Router();
    admin.get("/users/:id", (_q, r) => r.end());
    admin.patch("/users/:id/role", (_q, r) => r.end());
    api.use("/admin", admin);
    api.route("/items").get((_q, r) => r.end()).post((_q, r) => r.end());
    app.use("/api", api);
    app.get("/health", (_q, r) => r.end());
    expect(routeTable(app)).toEqual([
      { method: "patch", path: "/api/admin/users/{id}/role" },
      { method: "get", path: "/api/admin/users/{id}" },
      { method: "get", path: "/api/items" },
      { method: "post", path: "/api/items" },
      { method: "get", path: "/health" },
    ].sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path))));
  });
});

describe("OpenAPI coverage of the real app", () => {
  const doc = generateOpenApiDocument() as {
    paths: Record<string, Record<string, { tags?: string[]; summary?: string; responses?: object }>>;
    tags?: { name: string; description?: string }[];
  };
  const mounted = routeTable(createApp()).filter((r) => !/^\/(health|ready|docs)(\/|$)/.test(r.path));

  it("documents 100% of mounted API operations, each with a tag, summary and responses", () => {
    expect(mounted.length).toBeGreaterThan(150);
    const missing = mounted.filter((r) => !doc.paths[r.path]?.[r.method]).map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
    for (const r of mounted) {
      const op = doc.paths[r.path][r.method];
      expect(op.tags?.length, `${r.method} ${r.path}`).toBeGreaterThan(0);
      expect(op.summary, `${r.method} ${r.path}`).toBeTruthy();
      expect(Object.keys(op.responses ?? {}).length, `${r.method} ${r.path}`).toBeGreaterThan(0);
    }
  });

  it("every tag used has a description (Swagger UI groups)", () => {
    const declared = new Set((doc.tags ?? []).filter((t) => t.description).map((t) => t.name));
    const used = new Set(Object.values(doc.paths).flatMap((ops) => Object.values(ops).flatMap((o) => o.tags ?? [])));
    expect([...used].filter((t) => !declared.has(t))).toEqual([]);
  });
});
