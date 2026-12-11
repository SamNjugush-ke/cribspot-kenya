#!/usr/bin/env node
// W4-B9 (U-2): every literal path the UI passes to apiGet/apiPost/apiPatch/apiPut/apiDelete must match an
// operation (path + method) in the committed OpenAPI document (backend/openapi/openapi.json).
// A `${…}` template segment matches one path segment; fully dynamic paths (a variable, not a literal) are
// listed as warnings. Fails on any literal path that matches no operation.
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const SPEC = path.join(__dirname, "..", "..", "backend", "openapi", "openapi.json");
const doc = JSON.parse(fs.readFileSync(SPEC, "utf8"));

const ops = [];
for (const [p, item] of Object.entries(doc.paths || {})) {
  const segs = p.replace(/^\/api/, "").split("/").filter(Boolean);
  for (const m of Object.keys(item)) if (/^(get|post|put|patch|delete)$/.test(m)) ops.push({ method: m.toUpperCase(), segs });
}

const METHOD = { apiGet: "GET", apiPost: "POST", apiPatch: "PATCH", apiPut: "PUT", apiDelete: "DELETE" };
const CALL = /\b(apiGet|apiPost|apiPatch|apiPut|apiDelete)\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*\(\s*(?:`((?:[^`$]|\$\{[^}]*\}|\$)*)`|'([^']*)'|"([^"]*)")/g;
const DYNAMIC = /\b(apiGet|apiPost|apiPatch|apiPut|apiDelete)\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*\(\s*([A-Za-z_$][\w$.]*)\s*[,)]/g;

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? files(p) : /\.(tsx?|jsx?)$/.test(d.name) ? [p] : [];
  });
}

/** Template literal → segments, each "*" (one dynamic segment) or a literal; null when the path itself is built from a variable. */
function segmentsOf(raw) {
  let p = raw.split("?")[0];
  if (/^\$\{/.test(p)) return null;
  // A template glued to a literal segment at the end (`/stays${qs}`) is a query string, not a segment.
  p = p.replace(/([^/])\$\{[^}]*\}$/, "$1");
  p = p.replace(/^\/api(?=\/)/, "");
  if (!p.startsWith("/")) return null;
  return p.split("/").filter(Boolean).map((s) => (/\$\{/.test(s) ? "*" : s));
}

function matches(method, segs) {
  return ops.some((o) => o.method === method && o.segs.length === segs.length && o.segs.every((s, i) => segs[i] === "*" || s === segs[i] || /^\{.+\}$/.test(s)));
}

const failures = [];
const warnings = [];
let checked = 0;
for (const f of files(SRC)) {
  const text = fs.readFileSync(f, "utf8");
  const rel = path.relative(SRC, f).split(path.sep).join("/");
  const line = (i) => text.slice(0, i).split("\n").length;
  for (const m of text.matchAll(CALL)) {
    const raw = m[2] ?? m[3] ?? m[4];
    const segs = segmentsOf(raw);
    if (!segs) {
      warnings.push(`${rel}:${line(m.index)} ${METHOD[m[1]]} ${raw} (built at run time)`);
      continue;
    }
    checked++;
    // A segment that is wholly a template (`${action}`) may stand for a literal action: try it as a wildcard.
    if (!matches(METHOD[m[1]], segs)) failures.push(`${rel}:${line(m.index)} ${METHOD[m[1]]} ${raw}`);
  }
  for (const m of text.matchAll(DYNAMIC)) warnings.push(`${rel}:${line(m.index)} ${METHOD[m[1]]} <${m[2]}> (variable path)`);
}

for (const w of warnings) console.warn(`api-paths:check warning — ${w}`);
if (failures.length) {
  console.error(`api-paths:check FAILED — ${failures.length} call(s) match no documented operation:`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`api-paths:check OK — ${checked} literal API paths match the OpenAPI document (${warnings.length} dynamic, not checked).`);
