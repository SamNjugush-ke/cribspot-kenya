// T-051 (R-M13, HIGH-STAKES): STK timestamp in Africa/Nairobi; Daraja token cached until 60 s
// before expiry; an M-PESA receipt belongs to one payment only (guarded migration).
import fs from "fs";
import path from "path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("axios", () => ({ default: http, ...http }));

import { darajaTimestamp, queryStkStatus, resetDarajaTokenCache } from "../src/utils/mpesa";
import { prisma, truncateAll } from "./support/db";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("STK timestamp", () => {
  it("is Nairobi time (UTC+3), whatever the server's zone", () => {
    expect(darajaTimestamp(new Date("2026-11-19T21:30:05Z"))).toBe("20261120003005"); // next day in Nairobi
    expect(darajaTimestamp(new Date("2026-01-01T00:00:00Z"))).toBe("20260101030000");
  });
});

describe("Daraja access token", () => {
  beforeEach(() => {
    resetDarajaTokenCache();
    http.get.mockReset();
    http.post.mockReset();
    http.get.mockResolvedValue({ data: { access_token: "tok-1", expires_in: "3599" } });
    http.post.mockResolvedValue({ data: { ResultCode: "0", ResultDesc: "ok" } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T08:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is reused until 60 s before expiry, then refreshed; parallel callers share one request", async () => {
    await Promise.all([queryStkStatus("ws_a"), queryStkStatus("ws_b")]);
    expect(http.get).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(Date.now() + (3599 - 61) * 1000)); // still inside the window
    await queryStkStatus("ws_c");
    expect(http.get).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(Date.now() + 2000)); // within the last 60 s
    http.get.mockResolvedValueOnce({ data: { access_token: "tok-2", expires_in: "3599" } });
    await queryStkStatus("ws_d");
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.post.mock.calls.at(-1)?.[2]?.headers?.Authorization).toBe("Bearer tok-2");
    expect(http.post.mock.calls.at(-1)?.[1]?.Timestamp).toBe(darajaTimestamp());
  });

  it("is not cached without a usable expires_in", async () => {
    http.get.mockResolvedValue({ data: { access_token: "tok-x" } });
    await queryStkStatus("ws_a");
    await queryStkStatus("ws_b");
    expect(http.get).toHaveBeenCalledTimes(2);
  });
});

describe("M-PESA receipt uniqueness", () => {
  async function twoPayments() {
    await truncateAll();
    const u = await prisma.user.create({ data: { name: "P", email: "p@mpesa.cribspot.test", password: "x", role: "LISTER" } });
    const plan = await prisma.subscriptionPlan.create({ data: { name: "P", price: 1, durationInDays: 30, totalListings: 1, featuredListings: 0 } });
    const mk = (key: string) => prisma.payment.create({ data: { userId: u.id, planId: plan.id, amount: 1, status: "PENDING", provider: "MPESA", idempotencyKey: key } });
    return [await mk("k1"), await mk("k2")];
  }

  it("a receipt can be stored on one payment only; payments without a receipt are unaffected", async () => {
    const [a, b] = await twoPayments();
    await prisma.payment.update({ where: { id: a.id }, data: { status: "SUCCESS", transactionCode: "SKD1ABC234" } });
    await expect(prisma.payment.update({ where: { id: b.id }, data: { status: "SUCCESS", transactionCode: "SKD1ABC234" } })).rejects.toMatchObject({ code: "P2002" });
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING");
    expect(await prisma.payment.count({ where: { transactionCode: null } })).toBe(1);
  });

  it("the migration stops, changing nothing, when duplicates already exist", async () => {
    const [a, b] = await twoPayments();
    const file = path.join(__dirname, "..", "prisma", "migrations", "20261120000000_payment_receipt_unique", "migration.sql");
    const guard = /DO \$\$[\s\S]*?END \$\$;/.exec(fs.readFileSync(file, "utf8"))![0];
    let message = "";
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`DROP INDEX "Payment_transactionCode_unique_not_null"`);
        await tx.payment.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { transactionCode: "DUP0000001" } });
        await tx.$executeRawUnsafe(guard);
        throw new Error("ROLLBACK: the guard let duplicates through"); // never commit this transaction
      })
      .catch((e: Error) => {
        message = e.message;
      });
    expect(message).toContain("T-051: duplicate Payment.transactionCode values exist");
    // rolled back: the index is still there and nothing was changed
    const idx = await prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM pg_indexes WHERE indexname = 'Payment_transactionCode_unique_not_null'`;
    expect(idx[0].n).toBe(1);
    expect(await prisma.payment.count({ where: { transactionCode: "DUP0000001" } })).toBe(0);
  });
});
