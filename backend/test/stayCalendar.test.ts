// W3-3 (SC-13, A-49 §17.6): the calendar ledger's exclusion constraint makes double booking impossible.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma, truncateAll } from "./support/db";

let listingId: string;
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const entry = (start: string, end: string, active = true) =>
  prisma.stayCalendarEntry.create({ data: { listingId, startDate: d(start), endDate: d(end), kind: "HOST_BLOCK", active } });

beforeEach(async () => {
  await truncateAll();
  const host = await prisma.user.create({ data: { name: "H", email: "h@cal.cribspot.test", password: "x", role: "LISTER" } });
  listingId = (await prisma.stayListing.create({ data: { hostId: host.id, slug: "cal-1", title: "Cal" } })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("no double booking (StayCalendarEntry_no_overlap)", () => {
  it("20 parallel overlapping inserts → exactly one succeeds; the others fail with 23P01", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => entry(`2027-01-${String(1 + (i % 3)).padStart(2, "0")}`, `2027-01-${String(5 + (i % 4)).padStart(2, "0")}`))
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((r) => r.status === "rejected") as PromiseRejectedResult[]) expect(String(r.reason)).toMatch(/23P01|StayCalendarEntry_no_overlap|exclusion/i);
    expect(await prisma.stayCalendarEntry.count({ where: { active: true } })).toBe(1);
  });

  it("half-open ranges: [1,3) and [3,5) both fit; inactive entries do not block; re-activating an overlap fails", async () => {
    await entry("2027-02-01", "2027-02-03");
    await entry("2027-02-03", "2027-02-05");
    const freed = await entry("2027-03-01", "2027-03-04", false);
    await entry("2027-03-02", "2027-03-03");
    await expect(prisma.stayCalendarEntry.update({ where: { id: freed.id }, data: { active: true } })).rejects.toThrow(/23P01|no_overlap|exclusion/i);
  });

  it("an empty or reversed range is refused (CHECK)", async () => {
    await expect(entry("2027-04-05", "2027-04-05")).rejects.toThrow(/valid_range|check/i);
    await expect(entry("2027-04-06", "2027-04-05")).rejects.toThrow(/valid_range|check/i);
  });
});
