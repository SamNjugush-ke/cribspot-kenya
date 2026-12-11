// W7j (A-68): the pure rules of the demo-photo seed — where it may run, what counts as an old demo illustration,
// and how photo sets are matched without reuse.
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { assertDemoTarget, illustrationHashes, isDemoIllustration, pickRentalSet, pickSet, pickStaySet, sha256 } from "../scripts/demo/demoPhotosRules";

const url = (host: string, db: string) => `postgresql://u:p@${host}:5432/${db}`;

describe("demo seed target guard", () => {
  it("allows only the local dev database or a local _test database", () => {
    expect(assertDemoTarget({ DATABASE_URL: url("localhost", "rentalskenya") }).database).toBe("rentalskenya");
    expect(assertDemoTarget({ DATABASE_URL: url("127.0.0.1", "cribspot_test") }).database).toBe("cribspot_test");
  });
  it("refuses production, remote hosts, other databases and a missing URL, saying why", () => {
    expect(() => assertDemoTarget({ NODE_ENV: "production", DATABASE_URL: url("localhost", "rentalskenya") })).toThrow(/NODE_ENV=production/);
    expect(() => assertDemoTarget({ DATABASE_URL: url("10.0.0.5", "rentalskenya") })).toThrow(/not local/);
    expect(() => assertDemoTarget({ DATABASE_URL: url("db.example.com", "rentalskenya") })).toThrow(/not local/);
    expect(() => assertDemoTarget({ DATABASE_URL: url("localhost", "cribspot_db") })).toThrow(/neither/);
    expect(() => assertDemoTarget({})).toThrow(/not set/);
    expect(() => assertDemoTarget({ DATABASE_URL: "nonsense" })).toThrow(/not a valid URL/);
  });
});

describe("demo illustration check", () => {
  const dir = path.join(__dirname, "..", "scripts", "demo", "photos");
  const hashes = illustrationHashes(dir);
  it("recognises the old illustrations by content and a missing file", () => {
    expect(hashes.size).toBeGreaterThan(0);
    const first = fs.readdirSync(dir).find((f) => f.startsWith("demo-"))!;
    expect(isDemoIllustration(fs.readFileSync(path.join(dir, first)), hashes, new Set())).toBe(true);
    expect(isDemoIllustration(null, hashes, new Set())).toBe(true);
  });
  it("recognises the stand-in by hash and never a real photo", () => {
    const standIn = Buffer.from("stand-in");
    expect(isDemoIllustration(standIn, hashes, new Set([sha256(standIn)]))).toBe(true);
    expect(isDemoIllustration(Buffer.from("a real upload"), hashes, new Set([sha256(standIn)]))).toBe(false);
  });
});

describe("photo set matching", () => {
  const rentals = ["apartment-1", "apartment-2", "studio-1", "house-1", "bungalow-1", "commercial-1"];
  const stays = ["beach-house-1", "pool-villa-1", "safari-camp-1", "safari-lodge-1", "mountain-cabin-1", "cottage-1", "lake-cottage-1", "city-apartment-1"];
  it("matches rentals by unit type", () => {
    expect(pickRentalSet("Shop", rentals, new Map())).toBe("commercial-1");
    expect(pickRentalSet("Bungalow", rentals, new Map())).toBe("bungalow-1");
    expect(pickRentalSet("Bedsitter", rentals, new Map())).toBe("studio-1");
    expect(pickRentalSet("Apartment", rentals, new Map())).toBe("apartment-1");
  });
  it("matches stays by type and place", () => {
    expect(pickStaySet({ county: "Narok", propertyType: "Safari tent" }, stays, new Map())).toBe("safari-camp-1");
    expect(pickStaySet({ county: "Kwale", area: "Diani", propertyType: "Apartment" }, stays, new Map())).toBe("pool-villa-1");
    expect(pickStaySet({ county: "Laikipia", area: "Nanyuki", propertyType: "House" }, stays, new Map())).toBe("mountain-cabin-1");
    expect(pickStaySet({ county: "Nakuru", area: "Naivasha", propertyType: "House" }, stays, new Map())).toBe("lake-cottage-1");
    expect(pickStaySet({ county: "Nairobi", area: "Westlands", propertyType: "Hostel" }, stays, new Map())).toBe("city-apartment-1");
    expect(pickStaySet({ county: "Mombasa", area: "Nyali", propertyType: "Apartment" }, [...stays, "sea-view-apartment-1"], new Map())).toBe("sea-view-apartment-1");
  });
  it("never reuses a set while unused sets remain", () => {
    const use = new Map<string, number>();
    const picks = rentals.map(() => pickSet(["apartment-"], rentals, use));
    expect(new Set(picks).size).toBe(rentals.length);
    expect(picks.slice(0, 2)).toEqual(["apartment-1", "apartment-2"]);
    expect(pickSet(["apartment-"], rentals, use)).toMatch(/^apartment-/); // all used: reuse a preferred one
  });
});
