// backend/scripts/demo/demoPhotosRules.ts — W7j (A-68): the pure rules of the demo-photo seed, unit-tested
// (test/demoPhotos.test.ts): where it may run, what counts as an old demo illustration, and which photo set a
// listing gets. No database or network access here.
import crypto from "crypto";
import fs from "fs";
import path from "path";

export class DemoTargetError extends Error {}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * The seed writes demo data, so it runs only on the owner's local dev database (`rentalskenya`) or a local
 * test database (name ending in `_test`), never with NODE_ENV=production. Throws with the reason otherwise.
 */
export function assertDemoTarget(env: Record<string, string | undefined>): { database: string; host: string } {
  if (env.NODE_ENV === "production") throw new DemoTargetError("refusing to run with NODE_ENV=production");
  if (!env.DATABASE_URL) throw new DemoTargetError("refusing to run: DATABASE_URL is not set");
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    throw new DemoTargetError("refusing to run: DATABASE_URL is not a valid URL");
  }
  const host = url.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) throw new DemoTargetError(`refusing to run: the database host "${host}" is not local (localhost or 127.0.0.1)`);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (database !== "rentalskenya" && !database.endsWith("_test")) {
    throw new DemoTargetError(`refusing to run: the database "${database}" is neither the dev database rentalskenya nor a _test database`);
  }
  return { database, host };
}

export const sha256 = (buf: Buffer) => crypto.createHash("sha256").update(buf).digest("hex");

/** Content hashes of the old demo illustrations (scripts/demo/photos/demo-*.jpg). */
export function illustrationHashes(dir = path.join(__dirname, "photos")): Set<string> {
  const out = new Set<string>();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) if (/^demo-.*\.(jpe?g|png|webp)$/i.test(f)) out.add(sha256(fs.readFileSync(path.join(dir, f))));
  return out;
}

/**
 * A photo the seed may replace: one of the old demo illustrations (matched by content hash) or the generated
 * PNG stand-in (seedDemo.generatedPng, matched by hash). Real uploads are never replaced. `null` = file missing.
 */
export function isDemoIllustration(buf: Buffer | null, demoHashes: Set<string>, standInHashes: Set<string>): boolean {
  if (!buf) return true;
  const h = sha256(buf);
  return demoHashes.has(h) || standInHashes.has(h);
}

type Usage = Map<string, number>;

function expand(prefixes: string[], keys: string[]): string[] {
  const out: string[] = [];
  for (const p of prefixes) for (const k of keys) if (k.startsWith(p) && !out.includes(k)) out.push(k);
  return out;
}

/**
 * Picks a set: the first unused preferred set; else any unused set (in manifest order); only when every set
 * has been used once, the least-used preferred set. Records the use.
 */
export function pickSet(preferred: string[], keys: string[], usage: Usage): string {
  const prefs = expand(preferred, keys);
  const unused = (k: string) => !usage.get(k);
  let pick = prefs.find(unused) ?? keys.find(unused);
  if (!pick) {
    const pool = prefs.length ? prefs : keys;
    pick = pool.reduce((a, b) => ((usage.get(b) ?? 0) < (usage.get(a) ?? 0) ? b : a), pool[0]);
  }
  usage.set(pick, (usage.get(pick) ?? 0) + 1);
  return pick;
}

/** Rentals: shop or office → commercial; bungalow or house → bungalow/house; studio or bedsitter → studio; else apartment. */
export function rentalPreference(unitType: string): string[] {
  const t = unitType.trim().toLowerCase();
  if (/shop|office|warehouse|commercial/.test(t)) return ["commercial-"];
  if (/bungalow/.test(t)) return ["bungalow-", "house-"];
  if (/house|townhouse|mansion|maisonette/.test(t)) return ["house-", "bungalow-"];
  if (/studio|bedsitter|hostel/.test(t)) return ["studio-"];
  return ["apartment-"];
}

export function pickRentalSet(unitType: string, keys: string[], usage: Usage): string {
  return pickSet(rentalPreference(unitType), keys, usage);
}

const BEACH = ["Kwale", "Kilifi", "Mombasa"];
const SAFARI = ["Narok", "Laikipia", "Kajiado", "Taita-Taveta", "Taita Taveta"];

/**
 * Stays: what the place is (camp/tent, lodge, beach house, villa, cottage) first, then where it is — beach in
 * Kwale, Kilifi or Mombasa; Nyeri, Nanyuki or Limuru → cabin or cottage; Narok, Laikipia, Kajiado or
 * Taita-Taveta → lodge or camp; Naivasha or Nakuru → lake cottage; Nairobi → city apartment.
 */
export function stayPreference(s: { county?: string | null; area?: string | null; propertyType?: string | null }): string[] {
  const p = String(s.propertyType ?? "").toLowerCase();
  const area = String(s.area ?? "").toLowerCase();
  const county = String(s.county ?? "");
  const type: string[] = [];
  if (/camp|tent/.test(p)) type.push("safari-camp-", "safari-lodge-", "bush-lodge-");
  if (/lodge/.test(p)) type.push("safari-lodge-", "bush-lodge-", "safari-camp-");
  if (/beach house/.test(p)) type.push("beach-house-");
  if (/villa/.test(p)) type.push("pool-villa-");
  if (/cottage/.test(p)) type.push("cottage-", "beach-cottage-", "mountain-cabin-");
  if (/cabin/.test(p)) type.push("mountain-cabin-", "cottage-");
  if (/apartment/.test(p) && county === "Mombasa") type.push("sea-view-apartment-");
  const place: string[] = [];
  if (BEACH.includes(county)) place.push("pool-villa-", "beach-house-", "beach-cottage-");
  else if (/nanyuki|limuru|nyeri/.test(area) || county === "Nyeri" || county === "Kiambu") place.push("mountain-cabin-", "cottage-");
  else if (SAFARI.includes(county)) place.push("safari-lodge-", "safari-camp-", "bush-lodge-");
  else if (/naivasha/.test(area) || county === "Nakuru") place.push("lake-cottage-");
  else if (county === "Nairobi") place.push("city-apartment-");
  else place.push("family-house-", "cottage-");
  return [...type, ...place];
}

export function pickStaySet(s: { county?: string | null; area?: string | null; propertyType?: string | null }, keys: string[], usage: Usage): string {
  return pickSet(stayPreference(s), keys, usage);
}
