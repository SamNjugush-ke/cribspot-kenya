#!/usr/bin/env node
// T-054 (R-L1, R-L6, R-L7, R-L13, R-L15; SC-19): no developer-addressed or legacy copy in the UI.
// Part of `npm run check`. Prints the offending files and fails.
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const BANNED = [
  [/tell me what settings/i, "developer-addressed text"],
  [/Rentals Kenya/, "legacy product name"],
  [/\? "Rented"/, "UNPUBLISHED shown as Rented"],
  [/Signed in as\{' '\}/, "the old 'Signed in as ()' header"],
  // W4-B2 (§18): feedback through toasts and confirm dialogs (lib/feedback.tsx), never the browser's.
  [/(^|[^A-Za-z0-9_.$])(window\.)?(alert|confirm)\(/m, "window.alert / window.confirm (use notify / confirmAction)"],
  [/>\s*(RENTER|LISTER|SUPER_ADMIN)\s*</, "an internal role code shown as text"],
  [/>\s*Renters?\b|["'`]Renters?["'`]|\brenters\b(?![A-Za-z(])/, "\"renter\" in UI copy (say customer)"],
  // W4-B7 (PB-1): money is "KES 25,000", never "KES Ksh" or "Ksh".
  [/\bKsh\b/, "\"Ksh\" in prices (use KES)"],
  // W4-B9 (U-27): internal names and developer notes never appear in the admin UI.
  [/Strict Toggle|Seed Default Roles|Mapped to isBanned|merged server-side|VIEW_SYSTEM_LOGS gated|control tower|audit\/debug|backend\/uploads|backend analytics|audited server-side/, "developer wording in the UI"],
];
// Narrow exemptions (Brain ruling, 22 Nov 2026): each file is exempt only from the rule it needs.
const EXEMPT = {
  "app/dashboard/super/page.tsx": ["\"renter\" in UI copy (say customer)"], // API field names (users.renters)
  "lib/feedback.tsx": ["window.alert / window.confirm (use notify / confirmAction)"], // the replacement itself
  "lib/format.ts": ["\"Ksh\" in prices (use KES)"], // the comment stating the rule
  "app/dashboard/super/analytics/page.tsx": ["\"renter\" in UI copy (say customer)"], // API field names
};

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return files(p);
    return /\.(tsx|ts)$/.test(d.name) && !d.name.endsWith(".gen.ts") ? [p] : [];
  });
}

const hits = [];
for (const f of files(SRC)) {
  const text = fs.readFileSync(f, "utf8");
  const rel = path.relative(SRC, f).split(path.sep).join("/");
  for (const [re, why] of BANNED) {
    if ((EXEMPT[rel] || []).includes(why)) continue;
    if (re.test(text)) hits.push(`${rel}: ${why}`);
  }
}
if (hits.length) {
  console.error(`copy:check FAILED\n  ${hits.join("\n  ")}`);
  process.exit(1);
}
console.log("copy:check OK — no developer notes, legacy name or misleading status labels in src.");
