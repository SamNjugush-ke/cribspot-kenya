// backend/scripts/openapi-coverage.ts — `npm run openapi:coverage` (T-039e, A-41).
// Fails unless every route mounted by createApp() is documented in the generated OpenAPI document,
// and every documented operation exists. Non-API infrastructure (/health, /ready, /docs, /uploads
// static files) is listed separately and not part of the API contract.
import { createApp } from "../src/app";
import { generateOpenApiDocument } from "../src/lib/openapi/document";
import { routeTable } from "../src/lib/openapi/routeTable";

const NON_API = /^\/(health|ready|docs)(\/|$)/;

const app = createApp();
const mounted = routeTable(app).filter((r) => !NON_API.test(r.path));
const doc = generateOpenApiDocument() as { paths: Record<string, Record<string, { tags?: string[] }>>; tags?: { name: string; description?: string }[] };
const declaredTags = new Set((doc.tags ?? []).filter((t) => t.description).map((t) => t.name));
const undeclared = [...new Set(Object.values(doc.paths).flatMap((ops) => Object.values(ops).flatMap((o) => o.tags ?? [])))].filter((t) => !declaredTags.has(t));
const documented = new Set<string>();
for (const [p, ops] of Object.entries(doc.paths)) for (const m of Object.keys(ops)) documented.add(`${m} ${p}`);

const missing = mounted.filter((r) => !documented.has(`${r.method} ${r.path}`));
const mountedKeys = new Set(mounted.map((r) => `${r.method} ${r.path}`));
const phantom = [...documented].filter((k) => !mountedKeys.has(k));

const pct = mounted.length ? Math.round(((mounted.length - missing.length) / mounted.length) * 1000) / 10 : 100;
if (process.argv.includes("--list")) for (const r of missing) console.log(`MISSING ${r.method.toUpperCase()} ${r.path}`);
for (const t of undeclared) console.error(`  tag without a description: ${t}`);
if (missing.length || phantom.length || undeclared.length) {
  console.error(`openapi:coverage FAILED — ${mounted.length - missing.length}/${mounted.length} mounted operations documented (${pct}%).`);
  for (const r of missing.slice(0, 200)) console.error(`  undocumented: ${r.method.toUpperCase()} ${r.path}`);
  for (const k of phantom) console.error(`  documented but not mounted: ${k}`);
  process.exit(1);
}
console.log(`openapi:coverage OK — ${mounted.length}/${mounted.length} mounted operations documented (100%).`);
process.exit(0);
