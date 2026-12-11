// W6 step 1 (spec §4): the double-entry ledger and its database guards. Binding-proven: unbalanced posting
// refused (service and DB), entries append-only, negative host balances refused, the nightly invariant job
// detects a hand-made mismatch; package payments post 1200/4000.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import { checkLedgerInvariants, codeTotal, ensureAccount, postTransaction, runLedgerInvariantJob, balanceOf, ledgerDbError } from "../src/modules/ledger/ledger.service";
import { completeSuccessfulPayment } from "../src/modules/payments/mpesaCallback.service";
import { prisma, truncateAll } from "./support/db";

let hostId: string;
let superId: string;

beforeEach(async () => {
  await truncateAll();
  hostId = (await prisma.user.create({ data: { name: "Host", email: "h@ledger.cribspot.test", password: "x", role: "LISTER" } })).id;
  superId = (await prisma.user.create({ data: { name: "Super", email: "s@ledger.cribspot.test", password: "x", role: "SUPER_ADMIN" } })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

/** A collected booking of `total` with `fee`: Dr 1100 · Cr 2000 host (net) · Cr 2500 fee. */
const collect = (total: number, fee: number, reservationId = "res1") =>
  prisma.$transaction((tx) =>
    postTransaction(tx, {
      kind: "STAY_PAYMENT_COLLECTED",
      reservationId,
      lines: [
        { code: "1100", debit: total },
        { code: "2000", hostId, credit: total - fee, forReservationId: reservationId },
        { code: "2500", reservationId, credit: fee },
      ],
    })
  );

describe("postTransaction", () => {
  it("posts a balanced transaction, keeps account balances and the host wallet, and is idempotent by key", async () => {
    await collect(10_000, 400);
    expect(await codeTotal(prisma, "1100")).toBe(10_000);
    expect(await balanceOf(prisma, { code: "2000", hostId })).toBe(9_600);
    expect(await prisma.hostWallet.findUnique({ where: { hostId } })).toMatchObject({ pendingKes: 9_600, availableKes: 0 });
    const once = () =>
      prisma.$transaction((tx) => postTransaction(tx, { kind: "RELEASE", idempotencyKey: "release:res1", lines: [{ code: "2000", hostId, debit: 9_600 }, { code: "2100", hostId, credit: 9_600 }] }));
    const a = await once();
    const b = await once();
    expect(b).toEqual({ id: a!.id, replay: true });
    expect(await prisma.hostWallet.findUnique({ where: { hostId } })).toMatchObject({ pendingKes: 0, availableKes: 9_600 });
    expect((await checkLedgerInvariants()).ok).toBe(true);
  });

  it("refuses an unbalanced posting before writing anything (service)", async () => {
    await expect(prisma.$transaction((tx) => postTransaction(tx, { kind: "BAD", lines: [{ code: "1100", debit: 100 }, { code: "2400", credit: 99 }] }))).rejects.toMatchObject({ code: "LEDGER_UNBALANCED" });
    expect(await prisma.ledgerTransaction.count()).toBe(0);
    expect(await prisma.ledgerEntry.count()).toBe(0);
  });

  it("the database refuses an unbalanced transaction at commit (constraint trigger)", async () => {
    const write = prisma.$transaction(async (tx) => {
      const acc = await ensureAccount(tx, { code: "1100" });
      const t = await tx.ledgerTransaction.create({ data: { kind: "RAW" } });
      await tx.ledgerEntry.create({ data: { transactionId: t.id, accountId: acc, debitKes: 500 } });
    });
    await expect(write).rejects.toThrow(/LEDGER_UNBALANCED/);
    expect(await prisma.ledgerEntry.count()).toBe(0);
  });

  it("entries and transactions are append-only (update and delete refused)", async () => {
    await collect(1_000, 40);
    const e = await prisma.ledgerEntry.findFirstOrThrow();
    await expect(prisma.ledgerEntry.update({ where: { id: e.id }, data: { creditKes: e.creditKes + 1 } })).rejects.toThrow(/LEDGER_APPEND_ONLY/);
    await expect(prisma.ledgerEntry.delete({ where: { id: e.id } })).rejects.toThrow(/LEDGER_APPEND_ONLY/);
    await expect(prisma.ledgerTransaction.deleteMany({})).rejects.toThrow(/LEDGER_APPEND_ONLY/);
    expect(await prisma.ledgerEntry.count()).toBe(3);
  });

  it("a host balance can never go negative (the CHECK refuses; debt goes to 1300 explicitly)", async () => {
    await collect(1_000, 40);
    const over = prisma.$transaction((tx) => postTransaction(tx, { kind: "OVERDRAW", lines: [{ code: "2000", hostId, debit: 961 }, { code: "2300", reservationId: "res1", credit: 961 }] }));
    const err = await over.catch((e) => e);
    expect(ledgerDbError(err)?.code).toBe("INSUFFICIENT_BALANCE");
    expect(await prisma.hostWallet.findUnique({ where: { hostId } })).toMatchObject({ pendingKes: 960 });
    // The explicit debt posting is allowed: 1300 receivable funded from operating cash.
    await prisma.$transaction((tx) =>
      postTransaction(tx, {
        kind: "DISPUTE_REFUND_WITH_DEBT",
        lines: [
          { code: "2000", hostId, debit: 960 },
          { code: "1300", hostId, debit: 1 },
          { code: "2300", reservationId: "res1", credit: 961 },
          { code: "1100", debit: 1 },
          { code: "1200", credit: 1 },
        ],
      })
    );
    expect(await prisma.hostWallet.findUnique({ where: { hostId } })).toMatchObject({ pendingKes: 0, debtKes: 1 });
    expect((await checkLedgerInvariants()).ok).toBe(true);
  });
});

describe("nightly invariant job", () => {
  it("passes on a clean ledger and detects a hand-made mismatch, alerting super admins and the audit log", async () => {
    await collect(5_000, 200);
    expect((await runLedgerInvariantJob()).ok).toBe(true);
    expect(await prisma.notification.count()).toBe(0);

    // Tamper with the cached wallet (not through the ledger).
    await prisma.hostWallet.update({ where: { hostId }, data: { availableKes: { increment: 50 } } });
    const r1 = await runLedgerInvariantJob();
    expect(r1.ok).toBe(false);
    expect(r1.issues.join(" ")).toMatch(/Wallet of host/);
    expect(await prisma.notification.count({ where: { userId: superId, title: "Ledger check failed" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "LEDGER_INVARIANT_FAILED" } })).toBe(1);

    // Tamper with an account's cached balance → both the account drift and the 1100 rule are reported.
    await prisma.hostWallet.update({ where: { hostId }, data: { availableKes: 0 } });
    await prisma.ledgerAccount.update({ where: { key: "1100" }, data: { balanceKes: { increment: 7 } } });
    const r2 = await checkLedgerInvariants();
    expect(r2.issues.join(" ")).toMatch(/Account 1100: cached 5007, entries 5000/);
    expect(r2.issues.join(" ")).toMatch(/Guest funds held \(1100\) KES 5007/);
  });
});

describe("package payments", () => {
  it("a successful package payment posts Dr 1200 · Cr 4000 once, never to guest funds", async () => {
    const plan = await prisma.subscriptionPlan.create({ data: { name: "P", price: 250, durationInDays: 30, totalListings: 1, featuredListings: 0 } });
    const pay = await prisma.payment.create({ data: { userId: hostId, planId: plan.id, amount: 250, status: "PENDING", externalRef: "ws_1" } });
    expect(await completeSuccessfulPayment(pay.id, "RCPT1")).toBe(true);
    expect(await completeSuccessfulPayment(pay.id, "RCPT1")).toBe(false);
    expect(await codeTotal(prisma, "1200")).toBe(250);
    expect(await codeTotal(prisma, "4000")).toBe(250);
    expect(await codeTotal(prisma, "1100")).toBe(0);
    expect(await prisma.ledgerTransaction.count({ where: { kind: "PACKAGE_PAYMENT" } })).toBe(1);
  });
});
