// T-055 (R-L2, R-L3): every mounted route is registered once; orphaned modules are gone.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { routeRegistrations } from "../src/lib/openapi/routeTable";

describe("routes", () => {
  it("no method + path is registered twice (a second registration is unreachable)", () => {
    const seen = new Map<string, number>();
    for (const r of routeRegistrations(createApp())) {
      const k = `${r.method.toUpperCase()} ${r.path}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    expect([...seen].filter(([, n]) => n > 1).map(([k]) => k)).toEqual([]);
  });

  it("the orphaned modules stay deleted (routes/test.ts dumped users with password hashes)", () => {
    const src = path.join(__dirname, "..", "src");
    const gone = ["routes/admin.ts", "routes/test.ts", "controllers/marketing.controller.ts", "utils/mpesaClient.ts", "controllers/upload.controller.ts", "utils/cloudinary.ts", "utils/cache.ts"];
    expect(gone.filter((f) => fs.existsSync(path.join(src, f)))).toEqual([]);
  });
});
