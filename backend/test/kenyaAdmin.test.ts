// W4-B9 (U-4): the Kenyan administrative data the rental wizard and filters use is complete —
// 47 counties, 290 constituencies, 1,450 wards (IEBC structure), with no placeholder county.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

type Admin = Record<string, { constituencies: Record<string, { wards: string[] }> }>;
const data: Admin = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/kenya_admin.json"), "utf8"));

describe("Kenyan administrative data (U-4)", () => {
  it("has 47 counties, 290 constituencies and 1,450 wards, and no placeholder county", () => {
    const counties = Object.keys(data);
    const cons = counties.flatMap((c) => Object.keys(data[c].constituencies));
    const wards = counties.flatMap((c) => Object.values(data[c].constituencies).flatMap((k) => k.wards));
    expect(counties).toHaveLength(47);
    expect(cons).toHaveLength(290);
    expect(wards).toHaveLength(1450);
    expect(counties.some((c) => /unknown/i.test(c))).toBe(false);
  });

  it("every county has constituencies, every constituency has wards, and no name is blank", () => {
    for (const [county, v] of Object.entries(data)) {
      expect(county.trim()).toBe(county);
      expect(Object.keys(v.constituencies).length, county).toBeGreaterThan(0);
      for (const [name, k] of Object.entries(v.constituencies)) {
        expect(name.trim(), `${county} / ${name}`).toBe(name);
        expect(k.wards.length, `${county} / ${name}`).toBeGreaterThan(0);
        for (const w of k.wards) expect(w.trim().length, `${county} / ${name}`).toBeGreaterThan(0);
      }
    }
  });

  it("places well-known constituencies in their counties", () => {
    expect(Object.keys(data.Mombasa.constituencies)).toEqual(expect.arrayContaining(["Changamwe", "Nyali", "Likoni"]));
    expect(Object.keys(data.Kiambu.constituencies)).toEqual(expect.arrayContaining(["Thika Town", "Ruiru", "Kiambu"]));
    expect(Object.keys(data.Nairobi.constituencies)).toHaveLength(17);
    expect(Object.keys(data["Uasin Gishu"].constituencies).length).toBeGreaterThan(0);
  });
});
