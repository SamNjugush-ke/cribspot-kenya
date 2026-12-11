// W6 step 2 (spec §7, §13): payment settings and the versioned processing-fee schedule.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { computeFee, describeFee, type FeeScheduleInput } from "../src/modules/fees/fees.service";
import { invalidateRules, RULE_DEFAULTS } from "../src/modules/settings/platformRules";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let superAuth: string, adminAuth: string;

beforeEach(async () => {
  await truncateAll();
  invalidateRules();
  const s = await prisma.user.create({ data: { name: "S", email: "s@fee.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
  const a = await prisma.user.create({ data: { name: "A", email: "a@fee.cribspot.test", password: "x", role: "ADMIN" } });
  superAuth = `Bearer ${generateToken({ id: s.id, role: "SUPER_ADMIN" })}`;
  adminAuth = `Bearer ${generateToken({ id: a.id, role: "ADMIN" })}`;
});
afterAll(async () => {
  await prisma.systemSetting.deleteMany({});
  invalidateRules();
  await prisma.$disconnect();
});

const RANGES: FeeScheduleInput = {
  type: "RANGES",
  bands: [
    { upToKes: 5_000, type: "FLAT", flatKes: 150 },
    { upToKes: 50_000, type: "PERCENT", percentBp: 400 },
    { upToKes: null, type: "PERCENT", percentBp: 300 },
  ],
};

describe("computeFee", () => {
  it("percentage, flat, ranges, minimum/maximum, 0% — whole KES, never above the amount", () => {
    expect(computeFee({ type: "PERCENT", percentBp: 400 }, 21_000)).toBe(840);
    expect(computeFee({ type: "PERCENT", percentBp: 0 }, 21_000)).toBe(0);
    expect(computeFee({ type: "PERCENT", percentBp: 400 }, 1)).toBe(0);
    expect(computeFee({ type: "FLAT", flatKes: 300 }, 200)).toBe(200); // never above the amount
    expect(computeFee(RANGES, 5_000)).toBe(150);
    expect(computeFee(RANGES, 5_001)).toBe(200);
    expect(computeFee(RANGES, 60_000)).toBe(1_800);
    expect(computeFee({ type: "PERCENT", percentBp: 400, minFeeKes: 100 }, 1_000)).toBe(100);
    expect(computeFee({ type: "PERCENT", percentBp: 400, maxFeeKes: 500 }, 100_000)).toBe(500);
    expect(computeFee({ type: "PERCENT", percentBp: 400 }, 0)).toBe(0);
    expect(describeFee(RANGES)).toBe("KES 150 from KES 0 to KES 5,000; 4% from KES 5,001 to KES 50,000; 3% from KES 50,001");
  });
});

describe("fee schedule API", () => {
  it("is gated (MANAGE_PLATFORM_FEES), versioned, validated and audited; the public settings show the fee in force", async () => {
    expect((await request(app).get("/api/admin/fee-schedule").set("Authorization", adminAuth)).status).toBe(403);
    const g = await request(app).get("/api/admin/fee-schedule").set("Authorization", superAuth);
    expect(g.status).toBe(200);
    expect(g.body.current).toMatchObject({ version: 1, type: "PERCENT", percentBp: 400, description: "4%" });

    const noReason = await request(app).put("/api/admin/fee-schedule").set("Authorization", superAuth).send({ schedule: RANGES });
    expect(noReason.status).toBe(400);
    const badOrder = await request(app).put("/api/admin/fee-schedule").set("Authorization", superAuth).send({ schedule: { type: "RANGES", bands: [{ upToKes: 50_000, type: "FLAT", flatKes: 1 }, { upToKes: 5_000, type: "FLAT", flatKes: 1 }, { upToKes: null, type: "FLAT", flatKes: 1 }] }, reason: "Test order" });
    expect(badOrder.status).toBe(400);
    expect(badOrder.body.error.message).toMatch(/go up in order/);

    const saved = await request(app).put("/api/admin/fee-schedule").set("Authorization", superAuth).send({ schedule: RANGES, reason: "Bands for small bookings" });
    expect(saved.status).toBe(200);
    expect(saved.body.current.version).toBe(2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "FEE_SCHEDULE_UPDATED" } });
    expect(audit.metadata).toMatchObject({ reason: "Bands for small bookings", fromVersion: 1, toVersion: 2, from: "4%" });
    expect((await request(app).get("/api/settings/public")).body.currentFee).toMatchObject({ version: 2, type: "RANGES" });

    const preview = await request(app).post("/api/admin/fee-schedule/preview").set("Authorization", superAuth).send({ schedule: { type: "PERCENT", percentBp: 400 }, amountsKes: [21_000] });
    expect(preview.body.rows).toEqual([{ amountKes: 21_000, feeKes: 840, hostNetKes: 20_160 }]);
  });
});

describe("payment settings (spec §13)", () => {
  const save = (payments: object) => request(app).put("/api/admin/platform-rules").set("Authorization", superAuth).send({ rules: { ...RULE_DEFAULTS, payments: { ...RULE_DEFAULTS.payments, ...payments } }, reason: "Payment settings test" });
  it("defaults; 0 allowed for release delay, minimum withdrawal and cooling-off; at least 1 open withdrawal; B2C stays off", async () => {
    expect(RULE_DEFAULTS.payments).toEqual({ releaseDelayDays: 7, minWithdrawalKes: 500, payoutCoolingOffHours: 48, maxOpenWithdrawals: 1, cribspotBearsMpesaCharges: true, b2cPayoutsEnabled: false });
    expect((await save({ releaseDelayDays: 0, minWithdrawalKes: 0, payoutCoolingOffHours: 0 })).status).toBe(200);
    expect((await request(app).get("/api/settings/public")).body.payments).toMatchObject({ releaseDelayDays: 0, minWithdrawalKes: 0, payoutCoolingOffHours: 0 });
    expect((await save({ maxOpenWithdrawals: 0 })).status).toBe(400);
    const b2c = await save({ b2cPayoutsEnabled: true });
    expect(b2c.status).toBe(400);
    expect(b2c.body.error.message).toMatch(/not available yet/);
    expect((await request(app).get("/api/settings/public")).body.payments).not.toHaveProperty("b2cPayoutsEnabled");
  });
});
