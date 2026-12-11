// T-021 (HIGH-STAKES): M-PESA callback hardening. Daraja is mocked: no network calls.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";

const { queryStkStatus, initiateStkPush } = vi.hoisted(() => ({ queryStkStatus: vi.fn(), initiateStkPush: vi.fn() }));
vi.mock("../src/utils/mpesa", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/utils/mpesa")>();
  // Only the network calls are replaced; the response interpretation stays real.
  return { ...actual, queryStkStatus, initiateStkPush };
});

import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { reconcilePendingPayments } from "../src/modules/payments/mpesaCallback.service";
import { interpretStkQueryResponse } from "../src/utils/mpesa";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const TOKEN_PATH = () => `/api/payments/mpesa/callback/${env.MPESA_CALLBACK_TOKEN}`;
const REF = "ws_CO_TEST_0001";

let userId: string;
let planId: string;
let paymentId: string;

const ok = { kind: "RESULT", resultCode: 0, resultDesc: "The service request is processed successfully." } as const;
const cancelled = { kind: "RESULT", resultCode: 1032, resultDesc: "Request cancelled by user" } as const;
const unreachable = { kind: "INDETERMINATE", reason: "unreachable" } as const;

function callback(opts: { resultCode?: number; amount?: number | null; ref?: string } = {}) {
  const resultCode = opts.resultCode ?? 0;
  const items = [
    ...(opts.amount === null ? [] : [{ Name: "Amount", Value: opts.amount ?? 1 }]),
    { Name: "MpesaReceiptNumber", Value: "TST0RECEIPT1" },
    { Name: "TransactionDate", Value: 20261118120000 },
    { Name: "PhoneNumber", Value: 254700000001 },
  ];
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: "29115-34620561-1",
        CheckoutRequestID: opts.ref ?? REF,
        ResultCode: resultCode,
        ResultDesc: resultCode === 0 ? "The service request is processed successfully." : "Request cancelled by user",
        ...(resultCode === 0 ? { CallbackMetadata: { Item: items } } : {}),
      },
    },
  };
}

async function state() {
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const subs = await prisma.subscription.findMany({ where: { userId } });
  return { status: payment.status, transactionCode: payment.transactionCode, subs };
}

beforeEach(async () => {
  await truncateAll();
  queryStkStatus.mockReset();
  initiateStkPush.mockReset();
  const user = await prisma.user.create({
    data: { name: "Payer", email: "payer@pay.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" },
  });
  userId = user.id;
  planId = (
    await prisma.subscriptionPlan.create({
      data: { name: "Starter", price: 1, durationInDays: 60, totalListings: 5, featuredListings: 1 },
    })
  ).id;
  paymentId = (
    await prisma.payment.create({
      data: { userId, planId, amount: 1, status: "PENDING", provider: "MPESA", externalRef: REF, idempotencyKey: `${userId}:${planId}:1:new` },
    })
  ).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("shape and token", () => {
  it("rejects the forged simplified body: 400, no state change, no query", async () => {
    queryStkStatus.mockResolvedValue(ok);
    const res = await request(app).post("/api/payments/mpesa/callback").send({ providerRef: REF, resultCode: "0" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ResultCode: 1, ResultDesc: "Rejected: malformed callback" });
    const s = await state();
    expect(s.status).toBe("PENDING");
    expect(s.subs).toHaveLength(0);
    expect(queryStkStatus).not.toHaveBeenCalled();
  });

  it("ignores an unknown token: 404 and nothing processed", async () => {
    queryStkStatus.mockResolvedValue(ok);
    const res = await request(app).post("/api/payments/mpesa/callback/not-the-token-0000000000000000000000").send(callback());
    expect(res.status).toBe(404);
    expect((await state()).status).toBe("PENDING");
    expect(queryStkStatus).not.toHaveBeenCalled();
  });
});

describe("success path", () => {
  it("token path + query 0 + matching amount → SUCCESS, receipt stored, one package created, Daraja acknowledged", async () => {
    queryStkStatus.mockResolvedValue(ok);
    const res = await request(app).post(TOKEN_PATH()).send(callback());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ResultCode: 0, ResultDesc: "Accepted" });
    const s = await state();
    expect(s.status).toBe("SUCCESS");
    expect(s.transactionCode).toBe("TST0RECEIPT1");
    expect(s.subs).toHaveLength(1);
    expect(s.subs[0]).toMatchObject({ planId, remainingListings: 5, remainingFeatured: 1, isActive: true });
    expect(queryStkStatus).toHaveBeenCalledWith(REF);
  });

  it("legacy path success is also activated once the query confirms it", async () => {
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post("/api/payments/lnm-callback").send(callback()).expect(200);
    expect((await state()).status).toBe("SUCCESS");
  });

  it("extends the target subscription (activation semantics unchanged)", async () => {
    const sub = await prisma.subscription.create({
      data: { userId, planId, expiresAt: new Date(Date.now() + 10 * 86_400_000), remainingListings: 2, remainingFeatured: 0 },
    });
    await prisma.payment.update({ where: { id: paymentId }, data: { targetSubscriptionId: sub.id } });
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    const s = await state();
    expect(s.subs).toHaveLength(1);
    expect(s.subs[0]).toMatchObject({ remainingListings: 7, remainingFeatured: 1 });
    expect(s.subs[0].expiresAt.getTime()).toBeGreaterThan(sub.expiresAt.getTime() + 59 * 86_400_000);
  });

  it("a late success for an EXPIRED payment still activates (unchanged behaviour)", async () => {
    await prisma.payment.update({ where: { id: paymentId }, data: { status: "EXPIRED" } });
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    expect((await state()).status).toBe("SUCCESS");
  });
});

describe("guards", () => {
  it("amount mismatch → FAILED with an audited reason, no package", async () => {
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback({ amount: 2 })).expect(200);
    const s = await state();
    expect(s.status).toBe("FAILED");
    expect(s.subs).toHaveLength(0);
    const audit = await prisma.auditLog.findFirst({ where: { targetType: "PAYMENT", targetId: paymentId } });
    expect(audit?.action).toBe("PAYMENT_MARKED_FAILED");
    expect(audit?.metadata).toMatchObject({ reason: "AMOUNT_MISMATCH", expectedAmount: 1, callbackAmount: 2 });
  });

  it("missing amount → FAILED (never activated without a matching amount)", async () => {
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback({ amount: null })).expect(200);
    expect((await state()).status).toBe("FAILED");
  });

  it("success callback contradicted by the query → FAILED with an audited reason", async () => {
    queryStkStatus.mockResolvedValue(cancelled);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    const s = await state();
    expect(s.status).toBe("FAILED");
    expect(s.subs).toHaveLength(0);
    const audit = await prisma.auditLog.findFirst({ where: { targetId: paymentId } });
    expect(audit?.metadata).toMatchObject({ reason: "QUERY_NOT_CONFIRMED", queryResultCode: 1032 });
  });

  it("query unreachable → stays PENDING, still acknowledged", async () => {
    queryStkStatus.mockResolvedValue(unreachable);
    const res = await request(app).post(TOKEN_PATH()).send(callback());
    expect(res.body).toEqual({ ResultCode: 0, ResultDesc: "Accepted" });
    const s = await state();
    expect(s.status).toBe("PENDING");
    expect(s.subs).toHaveLength(0);
  });

  it("non-zero result on the token path → FAILED without a query", async () => {
    await request(app).post(TOKEN_PATH()).send(callback({ resultCode: 1032 })).expect(200);
    expect((await state()).status).toBe("FAILED");
    expect(queryStkStatus).not.toHaveBeenCalled();
  });

  it("non-zero result on a legacy path is not trusted alone: query 0 → stays PENDING", async () => {
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post("/api/payments/mpesa/callback").send(callback({ resultCode: 1032 })).expect(200);
    expect((await state()).status).toBe("PENDING");
  });

  it("non-zero result on a legacy path confirmed by the query → FAILED", async () => {
    queryStkStatus.mockResolvedValue(cancelled);
    await request(app).post("/api/payments/mpesa/callback").send(callback({ resultCode: 1032 })).expect(200);
    expect((await state()).status).toBe("FAILED");
  });

  it("a callback after SUCCESS is a no-op", async () => {
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    expect((await state()).subs).toHaveLength(1);
  });
});

describe("concurrency (binding proof target)", () => {
  it("two parallel identical success callbacks → exactly one activation", async () => {
    // Both requests pass the initial PENDING read before either commits.
    queryStkStatus.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 150));
      return ok;
    });
    const [a, b] = await Promise.all([
      request(app).post(TOKEN_PATH()).send(callback()),
      request(app).post(TOKEN_PATH()).send(callback()),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const s = await state();
    expect(s.status).toBe("SUCCESS");
    expect(s.subs).toHaveLength(1);
  });
});

describe("reconcile job (lost callbacks)", () => {
  async function age(minutes: number) {
    await prisma.payment.update({ where: { id: paymentId }, data: { createdAt: new Date(Date.now() - minutes * 60_000) } });
  }

  it("activates a PENDING payment older than 2 minutes when the query says 0", async () => {
    await age(3);
    queryStkStatus.mockResolvedValue(ok);
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 1, activated: 1 });
    const s = await state();
    expect(s.status).toBe("SUCCESS");
    expect(s.subs).toHaveLength(1);
  });

  it("fails it when the query reports a failure, leaves it when indeterminate, skips young ones", async () => {
    await age(1);
    queryStkStatus.mockResolvedValue(cancelled);
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 0 });
    await age(3);
    queryStkStatus.mockResolvedValue(unreachable);
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 1, stillPending: 1 });
    expect((await state()).status).toBe("PENDING");
    queryStkStatus.mockResolvedValue(cancelled);
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 1, failed: 1 });
    expect((await state()).status).toBe("FAILED");
  });
});

describe("W1-15: still-processing answers (Brain review H-020)", () => {
  const stillProcessing = () =>
    interpretStkQueryResponse({ ResultCode: "4999", ResultDesc: "Request in progress" }); // neutral text: only the 4999 rule applies

  it("query ResultCode 4999 → the payment stays PENDING (callback and reconcile)", async () => {
    queryStkStatus.mockImplementation(async () => stillProcessing());
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    expect((await state()).status).toBe("PENDING");
    await prisma.payment.update({ where: { id: paymentId }, data: { createdAt: new Date(Date.now() - 3 * 60_000) } });
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 1, stillPending: 1, failed: 0 });
    const s = await state();
    expect(s.status).toBe("PENDING");
    expect(s.subs).toHaveLength(0);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("interprets still-processing texts as INDETERMINATE and real results as RESULT", () => {
    expect(interpretStkQueryResponse({ ResultCode: 4999, ResultDesc: "" }).kind).toBe("INDETERMINATE");
    expect(interpretStkQueryResponse({ errorCode: "500.001.1001", errorMessage: "The transaction is being processed" }).kind).toBe("INDETERMINATE");
    expect(interpretStkQueryResponse({ ResultCode: "1", ResultDesc: "THE TRANSACTION IS STILL BEING PROCESSED" }).kind).toBe("INDETERMINATE");
    expect(interpretStkQueryResponse({ ResultCode: "0", ResultDesc: "The service request is processed successfully." })).toEqual({
      kind: "RESULT",
      resultCode: 0,
      resultDesc: "The service request is processed successfully.",
    });
    expect(interpretStkQueryResponse({ ResultCode: "1032", ResultDesc: "Request cancelled by user" })).toMatchObject({ kind: "RESULT", resultCode: 1032 });
    expect(interpretStkQueryResponse({}).kind).toBe("INDETERMINATE");
  });
});

describe("W1-15: recovery of query-based failures (Brain review H-020)", () => {
  async function failByReconcile() {
    await prisma.payment.update({ where: { id: paymentId }, data: { createdAt: new Date(Date.now() - 3 * 60_000) } });
    queryStkStatus.mockResolvedValue(cancelled);
    expect(await reconcilePendingPayments()).toMatchObject({ failed: 1 });
    expect((await state()).status).toBe("FAILED");
  }
  const recoveredCount = () => prisma.auditLog.count({ where: { action: "PAYMENT_RECOVERED", targetId: paymentId } });

  it("late confirmed success after a reconcile failure → SUCCESS + activation exactly once", async () => {
    await failByReconcile();
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    const s = await state();
    expect(s.status).toBe("SUCCESS");
    expect(s.transactionCode).toBe("TST0RECEIPT1");
    expect(s.subs).toHaveLength(1);
    expect(await recoveredCount()).toBe(1);
  });

  it("late confirmed success after a QUERY_NOT_CONFIRMED failure is recovered too; parallel duplicates activate once", async () => {
    queryStkStatus.mockResolvedValue(cancelled);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    expect((await state()).status).toBe("FAILED");
    queryStkStatus.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 150));
      return ok;
    });
    await Promise.all([request(app).post(TOKEN_PATH()).send(callback()), request(app).post(TOKEN_PATH()).send(callback())]);
    const s = await state();
    expect(s.status).toBe("SUCCESS");
    expect(s.subs).toHaveLength(1);
    expect(await recoveredCount()).toBe(1);
  });

  it("no recovery without query confirmation or with an amount mismatch", async () => {
    await failByReconcile();
    queryStkStatus.mockResolvedValue(unreachable);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback({ amount: 2 })).expect(200);
    const s = await state();
    expect(s.status).toBe("FAILED");
    expect(s.subs).toHaveLength(0);
    expect(await recoveredCount()).toBe(0);
  });

  it("a payment FAILED by a trusted failure callback (user cancelled) is never recovered", async () => {
    await request(app).post(TOKEN_PATH()).send(callback({ resultCode: 1032 })).expect(200);
    expect((await state()).status).toBe("FAILED");
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    await request(app).post("/api/payments/mpesa/callback").send(callback()).expect(200);
    const s = await state();
    expect(s.status).toBe("FAILED");
    expect(s.subs).toHaveLength(0);
    expect(await recoveredCount()).toBe(0);
  });
});

describe("W1-15: initiation validates targetSubscriptionId before any STK push", () => {
  it("a foreign targetSubscriptionId → 400 and no STK call; a non-string one → 400", async () => {
    const other = await prisma.user.create({
      data: { name: "Other", email: "other@pay.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" },
    });
    const foreign = await prisma.subscription.create({
      data: { userId: other.id, planId, startedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 1, remainingFeatured: 0, isActive: true },
    });
    const auth = `Bearer ${generateToken({ id: userId, role: "LISTER" })}`;
    const paymentsBefore = await prisma.payment.count();
    const res = await request(app)
      .post("/api/payments/mpesa/init")
      .set("Authorization", auth)
      .send({ planId, phone: "0700000001", targetSubscriptionId: foreign.id });
    expect(res.status).toBe(400);
    const bad = await request(app)
      .post("/api/payments/mpesa/init")
      .set("Authorization", auth)
      .send({ planId, phone: "0700000001", targetSubscriptionId: { not: "a string" } });
    expect(bad.status).toBe(400);
    expect(initiateStkPush).not.toHaveBeenCalled();
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });
});

/**
 * A-60 (W6 close, H-038): package checkout gets the same 90 s prompt window as stay pay (W6c). Recorded Daraja
 * answers from the live test of 6 Dec 2026: 1037 "DS timeout user cannot be reached" and 1038 "No response from
 * user" arrived by callback after 18–29 s while the prompt had not reached the phone.
 */
describe("A-60: the STK prompt window for package checkout", () => {
  const failure = (code: number, desc: string) => ({ Body: { stkCallback: { MerchantRequestID: "29115-34620561-1", CheckoutRequestID: REF, ResultCode: code, ResultDesc: desc } } });
  const age = (ms: number) => prisma.payment.update({ where: { id: paymentId }, data: { createdAt: new Date(Date.now() - ms) } });
  const row = () => prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });

  it("an early 1037 (18 s) leaves the payment PENDING; a later success callback activates the package", async () => {
    await age(18_000);
    await request(app).post(TOKEN_PATH()).send(failure(1037, "DS timeout user cannot be reached")).expect(200);
    expect(await row()).toMatchObject({ status: "PENDING", earlyResultCode: 1037, earlyResultDesc: "DS timeout user cannot be reached", resultCode: null });
    expect(queryStkStatus).not.toHaveBeenCalled();
    queryStkStatus.mockResolvedValue(ok);
    await request(app).post(TOKEN_PATH()).send(callback()).expect(200);
    const s = await state();
    expect(s.status).toBe("SUCCESS");
    expect(s.subs).toHaveLength(1);
  });

  it("inside the window reconcile does not ask; after it, 'being processed' keeps it PENDING and a 1037 query fails it with the code stored", async () => {
    await age(29_000);
    await request(app).post(TOKEN_PATH()).send(failure(1038, "No response from user")).expect(200);
    expect(await row()).toMatchObject({ status: "PENDING", earlyResultCode: 1038 });
    queryStkStatus.mockResolvedValue(interpretStkQueryResponse({ requestId: "ab-1", errorCode: "500.001.1001", errorMessage: "The transaction is being processed" }));
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 0 });
    await age(120_000);
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 1, stillPending: 1 });
    queryStkStatus.mockResolvedValue(interpretStkQueryResponse({ ResultCode: "1037", ResultDesc: "DS timeout user cannot be reached" }));
    expect(await reconcilePendingPayments()).toMatchObject({ checked: 1, failed: 1 });
    expect(await row()).toMatchObject({ status: "FAILED", resultCode: 1037, resultDesc: "DS timeout user cannot be reached", resultVia: "RECONCILE" });
  });

  it("payer answers are final at once (1032); a 1037 after the window fails it by callback", async () => {
    await request(app).post(TOKEN_PATH()).send(failure(1032, "Request cancelled by user")).expect(200);
    expect(await row()).toMatchObject({ status: "FAILED", resultCode: 1032, resultVia: "CALLBACK" });
    await prisma.payment.update({ where: { id: paymentId }, data: { status: "PENDING", resultCode: null, resultVia: null } });
    await age(100_000);
    await request(app).post(TOKEN_PATH()).send(failure(1037, "DS timeout user cannot be reached")).expect(200);
    expect(await row()).toMatchObject({ status: "FAILED", resultCode: 1037, resultVia: "CALLBACK" });
    expect((await state()).subs).toHaveLength(0);
  });
});
