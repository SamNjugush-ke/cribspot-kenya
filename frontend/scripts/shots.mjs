// Local design review helper (W4): screenshots of pages at 375 / 768 / 1280 px from the running dev
// server. Usage: node scripts/shots.mjs <outDir> /path [/path …]   (BASE env, default http://localhost:3000)
// AS_ROLE=LISTER|RENTER|ADMIN|… signs in as that local UAT account first (credentials are read from the
// gitignored backend/.uat/accounts.local.json and never printed). Local development only.
import { chromium } from "@playwright/test";
import fs from "fs";
import path from "path";

const [outDir, ...paths] = process.argv.slice(2);
const base = process.env.BASE || "http://localhost:3000";
fs.mkdirSync(outDir, { recursive: true });
let session = null;
if (process.env.AS_ROLE) {
  const creds = JSON.parse(fs.readFileSync(new URL("../../backend/.uat/accounts.local.json", import.meta.url), "utf8"));
  const c = (Array.isArray(creds) ? creds : creds.accounts).find((x) => x.role === process.env.AS_ROLE);
  if (!c) throw new Error(`No UAT account for ${process.env.AS_ROLE}`);
  const api = process.env.API || "http://localhost:4000";
  const r = await fetch(`${api}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: c.email, password: c.password }) });
  if (!r.ok) throw new Error(`UAT ${process.env.AS_ROLE} sign-in failed (${r.status})`);
  const body = await r.json();
  session = { token: body.token, user: JSON.stringify(body.user) };
}
const browser = await chromium.launch();
for (const width of (process.env.WIDTHS || "375,1280").split(",").map(Number)) {
  const page = await browser.newPage({ viewport: { width, height: width < 700 ? 800 : 900 } });
  if (session) await page.addInitScript((s) => { localStorage.setItem("rk_token", s.token); localStorage.setItem("rk_user", s.user); }, session);
  for (const p of paths) {
    await page.goto(base + p, { waitUntil: "networkidle", timeout: 120_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    const file = path.join(outDir, `${p.replace(/[^a-z0-9]+/gi, "_") || "home"}-${width}.png`);
    await page.screenshot({ path: file, fullPage: process.env.FULL === "1" });
    console.log(file);
  }
  await page.close();
}
await browser.close();
