// W6 step 5 (A-55, spec §5–§6): host wallet, payout methods, withdrawals. Binding-proven: two concurrent requests →
// one succeeds; over-available and below-minimum refused (minimum 0 allowed); cooling-off enforced (0 disables);
// wrong password refused; amount-sent mismatch, self-processing and duplicate reference refused; invariant holds.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn(async () => ({ messageId: "x" })) }));
vi.mock("../src/utils/mailer", () => ({ sendMail, verifySmtp: async () => undefined }));
import bcrypt from "bcryptjs";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { checkLedgerInvariants, codeTotal, postTransaction } from "../src/modules/ledger/ledger.service";
import { invalidateRules, RULE_DEFAULTS } from "../src/modules/settings/platformRules";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PASSWORD = "host-wallet-password-1";
type U = { id: string; auth: string };
let host: U, superA: U;
let seq = 0;
const mk = async (email: string, role: "LISTER" | "SUPER_ADMIN") => {
  const u = await prisma.user.create({ data: { name: email.split("@")[0], email, password: await bcrypt.hash(PASSWORD, 4), role, phone: `2547${String(40000000 + seq++).slice(-8)}` } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const key = () => `wd-${Date.now()}-${++seq}-abcdefgh`;
async function setPayments(p: Partial<typeof RULE_DEFAULTS.payments>) {
  const row = await prisma.systemSetting.findFirst();
  const config = { ...((row?.config ?? {}) as object), payments: { ...RULE_DEFAULTS.payments, ...p } };
  if (row) await prisma.systemSetting.update({ where: { id: row.id }, data: { config } });
  else await prisma.systemSetting.create({ data: { brandName: "CribSpot", supportEmail: "s@x.test", config } });
  invalidateRules();
}
/** Released earnings for a host: Dr 1100 · Cr 2100 (as after a release). */
const fund = (hostId: string, amount: number) => prisma.$transaction((tx) => postTransaction(tx, { kind: "TEST_RELEASED", lines: [{ code: "1100", debit: amount }, { code: "2100", hostId, credit: amount }] }));
const addMethod = (u: U, body: object) => request(app).post("/api/wallet/payout-methods").set("Authorization", u.auth).send(body);
const withdraw = (u: U, body: object, k = key()) => request(app).post("/api/wallet/withdrawals").set("Authorization", u.auth).set("Idempotency-Key", k).send(body);
const wallet = (u: U) => request(app).get("/api/wallet").set("Authorization", u.auth);
const invariantOk = async () => expect((await checkLedgerInvariants()).issues).toEqual([]);

/** A usable M-PESA method (name approved, no cooling-off). */
async function usableMethod(u: U = host) {
  await setPayments({ payoutCoolingOffHours: 0 });
  const m = await addMethod(u, { type: "MPESA", accountName: "Host Name", mpesaPhone: "0712345678", password: PASSWORD });
  await prisma.hostPayoutMethod.update({ where: { id: m.body.id }, data: { nameCheck: "APPROVED" } });
  return m.body.id as string;
}

beforeEach(async () => {
  await truncateAll();
  invalidateRules();
  sendMail.mockClear();
  host = await mk("host@wl.cribspot.test", "LISTER");
  superA = await mk("super@wl.cribspot.test", "SUPER_ADMIN");
});
afterAll(async () => {
  await prisma.systemSetting.deleteMany({});
  invalidateRules();
  await prisma.$disconnect();
});

describe("payout methods", () => {
  it("need the password, email the host, wait for the first name check and the cooling-off (48 h default; 0 = none)", async () => {
    expect((await addMethod(host, { type: "MPESA", accountName: "Host Name", mpesaPhone: "0712345678", password: "wrong" })).body.error.code).toBe("WRONG_PASSWORD");
    const m = await addMethod(host, { type: "MPESA", accountName: "Host Name", mpesaPhone: "0712345678", password: PASSWORD });
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({ nameCheck: "PENDING", usable: false, display: "M-PESA +254 7•• ••• 678" });
    expect(new Date(m.body.usableFrom).getTime() - Date.now()).toBeGreaterThan(47 * 3_600_000);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sendMail.mock.calls[0])).not.toContain("0712345678");
    // The admin checks the name; the cooling-off still applies.
    expect((await request(app).post(`/api/admin/finance/payout-name-checks/${m.body.id}/approve`).set("Authorization", superA.auth)).status).toBe(200);
    expect((await request(app).get("/api/wallet/payout-methods").set("Authorization", host.auth)).body[0]).toMatchObject({ nameCheck: "APPROVED", usable: false });
    await fund(host.id, 1_000);
    expect((await withdraw(host, { payoutMethodId: m.body.id, password: PASSWORD })).body.error.code).toBe("METHOD_NOT_USABLE");
    // Cooling-off 0: a new method (no name check needed any more) is usable at once.
    await setPayments({ payoutCoolingOffHours: 0 });
    const b = await addMethod(host, { type: "BANK", accountName: "Host Name", bankName: "KCB", accountNumber: "1234567890", password: PASSWORD });
    expect(b.body).toMatchObject({ nameCheck: "NOT_NEEDED", usable: true, display: "KCB ••••7890" });
    const stored = await prisma.hostPayoutMethod.findUniqueOrThrow({ where: { id: b.body.id } });
    expect(stored.accountNumberEnc).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain("1234567890");
    expect((await withdraw(host, { payoutMethodId: b.body.id, password: PASSWORD })).status).toBe(201);
  });
});

describe("withdrawal requests", () => {
  it("amount rules: default all, over-available and below-minimum refused, minimum 0 allowed; wrong password refused; the reasons are shown", async () => {
    const methodId = await usableMethod();
    let w = (await wallet(host)).body;
    expect(w.canWithdraw).toBe(false);
    expect(w.blockers.join(" ")).toMatch(/Nothing is available/);
    await fund(host.id, 400);
    w = (await wallet(host)).body;
    expect(w.blockers.join(" ")).toMatch(/smallest withdrawal is KES 500/);
    expect((await withdraw(host, { payoutMethodId: methodId, password: PASSWORD })).body.error.code).toBe("BELOW_MINIMUM");
    await setPayments({ payoutCoolingOffHours: 0, minWithdrawalKes: 0 });
    expect((await withdraw(host, { amountKes: 401, payoutMethodId: methodId, password: PASSWORD })).body.error.code).toBe("OVER_AVAILABLE");
    expect((await withdraw(host, { amountKes: 1, payoutMethodId: methodId, password: "nope" })).body.error.code).toBe("WRONG_PASSWORD");
    const ok = await withdraw(host, { amountKes: 1, payoutMethodId: methodId, password: PASSWORD });
    expect(ok.status).toBe(201);
    expect((await wallet(host)).body.tiles).toMatchObject({ availableKes: 399, inWithdrawalKes: 1 });
    await invariantOk();
  });

  it("two requests at once: exactly one succeeds (one open withdrawal; and the balance cannot be spent twice)", async () => {
    const methodId = await usableMethod();
    await fund(host.id, 1_000);
    const two = await Promise.all([withdraw(host, { amountKes: 800, payoutMethodId: methodId, password: PASSWORD }), withdraw(host, { amountKes: 800, payoutMethodId: methodId, password: PASSWORD })]);
    expect(two.map((r) => r.status).sort()).toEqual([201, 409]);
    // With several open withdrawals allowed, the balance still cannot be spent twice.
    await request(app).post(`/api/wallet/withdrawals/${two.find((r) => r.status === 201)!.body.id}/cancel`).set("Authorization", host.auth);
    await setPayments({ payoutCoolingOffHours: 0, maxOpenWithdrawals: 5 });
    const again = await Promise.all([withdraw(host, { amountKes: 800, payoutMethodId: methodId, password: PASSWORD }), withdraw(host, { amountKes: 800, payoutMethodId: methodId, password: PASSWORD })]);
    expect(again.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await prisma.hostWallet.findUniqueOrThrow({ where: { hostId: host.id } })).toMatchObject({ availableKes: 200, inWithdrawalKes: 800 });
    await invariantOk();
  });

  it("a host who owes CribSpot cannot withdraw; the Idempotency-Key returns the same withdrawal", async () => {
    const methodId = await usableMethod();
    await fund(host.id, 2_000);
    const k = key();
    const a = await withdraw(host, { amountKes: 600, payoutMethodId: methodId, password: PASSWORD }, k);
    const b = await withdraw(host, { amountKes: 600, payoutMethodId: methodId, password: PASSWORD }, k);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.id).toBe(a.body.id);
    await request(app).post(`/api/wallet/withdrawals/${a.body.id}/cancel`).set("Authorization", host.auth);
    await prisma.$transaction((tx) => postTransaction(tx, { kind: "TEST_DEBT", lines: [{ code: "1300", hostId: host.id, debit: 50 }, { code: "1100", debit: 50 }, { code: "1200", credit: 50 }, { code: "2300", reservationId: "r1", credit: 50 }] }));
    expect((await withdraw(host, { payoutMethodId: methodId, password: PASSWORD })).body.error.code).toBe("HOST_IN_DEBT");
    expect((await wallet(host)).body.blockers.join(" ")).toMatch(/You owe CribSpot KES 50/);
  });
});

describe("admin withdrawals queue", () => {
  it("review shows the full details (audited); mark paid needs the tick, the exact amount and a unique reference; never your own; reject returns the money", async () => {
    const methodId = await usableMethod();
    await fund(host.id, 3_000);
    const w = (await withdraw(host, { amountKes: 1_000, payoutMethodId: methodId, password: PASSWORD })).body;
    const review = await request(app).get(`/api/admin/finance/withdrawals/${w.id}`).set("Authorization", superA.auth);
    expect(review.body.payoutMethod).toMatchObject({ type: "MPESA", mpesaPhone: "254712345678", accountName: "Host Name" });
    expect(review.body.balances).toMatchObject({ availableKes: 2_000, inWithdrawalKes: 1_000 });
    expect(await prisma.auditLog.count({ where: { action: "PAYOUT_DETAILS_VIEWED" } })).toBe(1);
    const pay = (body: object, u: U = superA, id = w.id) => request(app).post(`/api/admin/finance/withdrawals/${id}/mark-paid`).set("Authorization", u.auth).send(body);
    const sentAt = new Date().toISOString();
    expect((await pay({ reference: "WDREF00001", amountSentKes: 999, sentAt, confirm: true })).body.error.code).toBe("AMOUNT_MISMATCH");
    await prisma.refundPayout.create({ data: { amountKes: 5, source: "SUSPENSE", reason: "x", status: "PAID", reference: "USEDREF001" } });
    await prisma.withdrawal.create({ data: { hostId: superA.id, amountKes: 5, payoutMethodId: methodId, methodSnapshot: {}, idempotencyKey: "other-xxxxxxxxxxxxxx", status: "PAID", reference: "USEDREF002" } });
    expect((await pay({ reference: "USEDREF002", amountSentKes: 1_000, sentAt, confirm: true })).body.error.code).toBe("DUPLICATE_REFERENCE");
    const ok = await pay({ reference: "WDREF00001", amountSentKes: 1_000, sentAt, chargesKes: 15, confirm: true });
    expect(ok.body).toMatchObject({ status: "PAID", reference: "WDREF00001" });
    expect(await prisma.hostWallet.findUniqueOrThrow({ where: { hostId: host.id } })).toMatchObject({ availableKes: 2_000, inWithdrawalKes: 0 });
    expect(await codeTotal(prisma, "1100")).toBe(2_000);
    expect(await codeTotal(prisma, "5000")).toBe(15);
    expect((await wallet(host)).body.tiles.paidOutKes).toBe(1_000);

    // Reject returns the money to available.
    const w2 = (await withdraw(host, { amountKes: 500, payoutMethodId: methodId, password: PASSWORD })).body;
    expect((await request(app).post(`/api/admin/finance/withdrawals/${w2.id}/reject`).set("Authorization", superA.auth).send({ reason: "The name does not match." })).body.status).toBe("REJECTED");
    expect(await prisma.hostWallet.findUniqueOrThrow({ where: { hostId: host.id } })).toMatchObject({ availableKes: 2_000, inWithdrawalKes: 0 });
    await invariantOk();
  });

  it("H-037 item 4: when CribSpot does not bear the charges, they are deducted and the host and guest are told in words", async () => {
    const methodId = await usableMethod();
    await setPayments({ payoutCoolingOffHours: 0, cribspotBearsMpesaCharges: false });
    await fund(host.id, 1_000);
    const w = (await withdraw(host, { amountKes: 1_000, payoutMethodId: methodId, password: PASSWORD })).body;
    const sentAt = new Date().toISOString();
    const pay = (body: object) => request(app).post(`/api/admin/finance/withdrawals/${w.id}/mark-paid`).set("Authorization", superA.auth).send(body);
    expect((await pay({ reference: "CHGREF0001", amountSentKes: 1_000, sentAt, chargesKes: 30, confirm: true })).body.error.code).toBe("AMOUNT_MISMATCH");
    expect((await pay({ reference: "CHGREF0001", amountSentKes: 970, sentAt, chargesKes: 30, confirm: true })).status).toBe(200);
    expect(await codeTotal(prisma, "5000")).toBe(0); // not CribSpot's expense
    const note = await prisma.notificationOutbox.findFirstOrThrow({ where: { userId: host.id, title: "Withdrawal paid" } });
    expect(note.body).toContain("Transfer charges of KES 30 were deducted, so KES 970 was sent to you.");
    expect((await wallet(host)).body.withdrawals[0]).toMatchObject({ amountKes: 1_000, chargesDeductedKes: 30, receivedKes: 970 });
    // A guest refund the same way.
    const guest = await prisma.user.create({ data: { name: "G", email: "g@wl.cribspot.test", password: "x", role: "RENTER" } });
    await prisma.$transaction((tx) => postTransaction(tx, { kind: "TEST_SUSPENSE", lines: [{ code: "1100", debit: 500 }, { code: "2400", credit: 500 }] }));
    const item = await prisma.refundPayout.create({ data: { amountKes: 500, source: "SUSPENSE", reason: "Late payment", guestId: guest.id } });
    expect((await request(app).post(`/api/admin/finance/refunds/${item.id}/mark-paid`).set("Authorization", superA.auth).send({ reference: "CHGREF0002", amountSentKes: 470, sentAt, chargesKes: 30, confirm: true })).status).toBe(200);
    expect((await prisma.notificationOutbox.findFirstOrThrow({ where: { userId: guest.id } })).body).toContain("Transfer charges of KES 30 were deducted, so KES 470 was sent to you.");
    await invariantOk();
  });

  it("an admin cannot process a withdrawal to their own account", async () => {
    const methodId = await usableMethod();
    const own = await prisma.withdrawal.create({ data: { hostId: superA.id, amountKes: 10, payoutMethodId: methodId, methodSnapshot: {}, idempotencyKey: "own-xxxxxxxxxxxxxxxxx" } });
    const r = await request(app).post(`/api/admin/finance/withdrawals/${own.id}/mark-paid`).set("Authorization", superA.auth).send({ reference: "SELFREF001", amountSentKes: 10, sentAt: new Date().toISOString(), confirm: true });
    expect(r.body.error.code).toBe("SELF_PROCESSING");
  });
});
