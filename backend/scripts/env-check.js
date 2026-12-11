#!/usr/bin/env node
/**
 * env:check — fails if code reads an environment variable that .env.example does not list.
 * Reads variable NAMES only; never opens real .env files or prints values.
 * Usage: node scripts/env-check.js <example-file> <path> [<path> ...]
 */
const fs = require("fs");
const path = require("path");

const [exampleFile, ...roots] = process.argv.slice(2);
if (!exampleFile || roots.length === 0) {
  console.error("usage: env-check.js <example-file> <path> [<path> ...]");
  process.exit(2);
}

const EXT = /\.(c|m)?(j|t)sx?$/;
const SKIP = new Set(["node_modules", ".next", "dist", "coverage"]);

function walk(p, out) {
  const st = fs.statSync(p);
  if (st.isFile()) {
    if (EXT.test(p)) out.push(p);
    return out;
  }
  for (const name of fs.readdirSync(p)) {
    if (SKIP.has(name)) continue;
    walk(path.join(p, name), out);
  }
  return out;
}

const PATTERNS = [
  /process\.env\.([A-Z][A-Z0-9_]*)/g, // process.env.NAME
  /process\.env\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g, // process.env["NAME"]
  /\benv\(\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\)/g, // prisma config env("NAME")
  /(?<![\w$.])env\.([A-Z][A-Z0-9_]*)/g, // validated config object: env.NAME (src/config/env.ts)
  /^\s+([A-Z][A-Z0-9_]*):\s*(?:optional\b|z\.)/gm, // keys of the Zod env schema
];
const DESTRUCTURE = /\{([^{}]*)\}\s*=\s*process\.env\b/g; // const { A, B: b } = process.env

const used = new Map(); // name -> first file
const self = path.resolve(__filename);
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const file of walk(root, [])) {
    if (path.resolve(file) === self) continue;
    const src = fs.readFileSync(file, "utf8");
    const add = (n) => { if (!used.has(n)) used.set(n, file); };
    for (const re of PATTERNS) for (const m of src.matchAll(re)) add(m[1]);
    for (const m of src.matchAll(DESTRUCTURE)) {
      for (const part of m[1].split(",")) {
        const n = part.split(":")[0].split("=")[0].trim();
        if (/^[A-Z][A-Z0-9_]*$/.test(n)) add(n);
      }
    }
  }
}

const listed = new Set(
  fs.readFileSync(exampleFile, "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/))
    .filter(Boolean)
    .map((m) => m[1])
);

const missing = [...used.keys()].filter((n) => !listed.has(n)).sort();
if (missing.length) {
  console.error(`env:check FAILED — read in code but missing from ${exampleFile}:`);
  for (const n of missing) console.error(`  ${n}  (first seen in ${used.get(n)})`);
  process.exit(1);
}
console.log(`env:check OK — ${used.size} variables read in code, all listed in ${exampleFile} (${listed.size} listed).`);
