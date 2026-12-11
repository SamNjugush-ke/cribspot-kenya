// H-037 (A-59): every permission a route checks exists in the Prisma enum, and every permission in the enum is
// offered (with a plain name) in Access control (frontend PERMISSION_GROUPS / PERMISSION_LABELS).
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { Permission } from "@prisma/client";

const backendSrc = path.resolve(__dirname, "..", "src");
const rbacTs = path.resolve(__dirname, "..", "..", "frontend", "src", "lib", "rbac.ts");

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
}
/** Permission strings used by route guards and documented route permissions. */
function usedPermissions(): Set<string> {
  const out = new Set<string>();
  for (const f of walk(backendSrc)) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/requirePermission\(\s*"([A-Z_]+)"/g)) out.add(m[1]);
    for (const m of s.matchAll(/permission:\s*"([A-Z_]+)"/g)) out.add(m[1]);
    for (const m of s.matchAll(/hasPermission\([^,]+,\s*"([A-Z_]+)"/g)) out.add(m[1]);
  }
  return out;
}
function block(src: string, name: string) {
  const i = src.indexOf(`export const ${name}`);
  return src.slice(i, src.indexOf("\n};", i));
}

describe("permission catalogue", () => {
  const enumValues = Object.values(Permission) as string[];
  const rbac = fs.readFileSync(rbacTs, "utf8");
  const offered = new Set([...block(rbac, "PERMISSION_GROUPS").matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]));
  const labelled = new Set([...block(rbac, "PERMISSION_LABELS").matchAll(/^\s+([A-Z_]+):/gm)].map((m) => m[1]));

  it("every permission a route guard checks exists in the Prisma enum", () => {
    const used = [...usedPermissions()];
    expect(used.length).toBeGreaterThan(15);
    expect(used.filter((p) => !enumValues.includes(p))).toEqual([]);
  });
  it("Access control offers every permission, each with a plain name, and nothing unknown", () => {
    expect(enumValues.filter((p) => !offered.has(p))).toEqual([]);
    expect(enumValues.filter((p) => !labelled.has(p))).toEqual([]);
    expect([...offered].filter((p) => !enumValues.includes(p))).toEqual([]);
    expect([...usedPermissions()].filter((p) => !offered.has(p))).toEqual([]);
  });
});
