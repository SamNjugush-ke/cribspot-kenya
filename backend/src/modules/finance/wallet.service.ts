// backend/src/modules/finance/wallet.service.ts — W6 (A-55, spec §5–§6): host wallet, payout methods, withdrawals.
//
//  - Payout methods (separate from the guest-facing HostPaymentMethod): M-PESA phone with the registered name, or a
//    bank account (number AES-256-GCM, HOST_PAYMENT_ENC_KEY). Adding or removing one needs the password, emails the
//    host and starts the cooling-off (payments.payoutCoolingOffHours; 0 = none). A host's first method waits for an
//    admin name check.
//  - Request: amount (default all available; ≥ payments.minWithdrawalKes; ≤ available), a usable method, password,
//    Idempotency-Key. Refused while the host owes CribSpot (1300 debt), is suspended, or already has
//    payments.maxOpenWithdrawals open. One transaction locks the wallet row and posts 2100 → 2200.
//  - The host may cancel while REQUESTED (reverse posting). An admin marks it paid after a review (amount sent =
//    amount requested, reference unique, never their own) → 2200 → 1100 (+ charges 5000/1200), or rejects it → 2100.
//  - Withdrawals carry no fee. Values are never logged; payout details are decrypted only in the audited admin review.
import bcrypt from "bcryptjs";
import { PayoutMethodType, Prisma, WithdrawalStatus as W } from "@prisma/client";
import type { Request } from "express";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { logger } from "../../lib/logger";
import { auditLog } from "../../utils/audit";
import { sendMail } from "../../utils/mailer";
import { balanceOf, postTransaction, ledgerDbError, reservationShare } from "../ledger/ledger.service";
import { getRules, formatHours } from "../settings/platformRules";
import { seal, open } from "../stays/secretBox";
import { isSuspended } from "../stays/hostStatus";
import { KENYAN_PHONE_HINT, maskKenyanPhone, normaliseKenyanMsisdn } from "../../lib/phone";
import { enqueue } from "../stays/outbox";
import { payoutProvider } from "./payoutProvider";
import { trackServer } from "../analytics/events";

type Tx = Prisma.TransactionClient;
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
const OPEN: W[] = [W.REQUESTED, W.APPROVED, W.PROCESSING];
/** H-037 (A-59): when CribSpot does not bear the transfer charges, say what was deducted and what arrived. */
export const chargesText = (bears: boolean, charges: number, amountKes: number) => (!bears && charges > 0 ? ` Transfer charges of ${kes(charges)} were deducted, so ${kes(amountKes - charges)} was sent to you.` : "");
/** Withdrawal requests per host per hour (A-58: rate limits are fixed in code). */
export const WITHDRAWAL_REQUESTS_PER_HOUR = 5;

async function checkPassword(userId: string, password: string | undefined) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { password: true } });
  if (!password || !(await bcrypt.compare(password, u.password))) throw new DomainError("WRONG_PASSWORD", 403, "That password is not right.");
}
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
async function emailHost(hostId: string, subject: string, text: string) {
  const u = await prisma.user.findUnique({ where: { id: hostId }, select: { email: true, name: true } });
  if (!u?.email) return;
  try {
    await sendMail({ to: u.email, subject, html: `<p>Hello ${escapeHtml(u.name ?? "")},</p><p>${escapeHtml(text)}</p><p>If this was not you, change your password and contact CribSpot support at once.</p>`, text });
  } catch (e) {
    logger.warn({ hostId, err: (e as Error)?.name }, "[wallet] email failed");
  }
}

/* --------------------------------- payout methods --------------------------------- */

export type PayoutMethodInput = { type: "MPESA" | "BANK"; accountName: string; mpesaPhone?: string; bankName?: string; bankBranch?: string; accountNumber?: string; password: string };

export function payoutMethodView(m: Prisma.HostPayoutMethodGetPayload<object>, now = new Date()) {
  const usable = m.active && m.usableFrom <= now && (m.nameCheck === "NOT_NEEDED" || m.nameCheck === "APPROVED");
  return {
    id: m.id,
    type: m.type,
    accountName: m.accountName,
    display: m.type === "MPESA" ? `M-PESA ${maskKenyanPhone(m.mpesaPhone)}` : `${m.bankName ?? "Bank"} ••••${m.accountLast4 ?? ""}`,
    bankName: m.bankName,
    active: m.active,
    nameCheck: m.nameCheck,
    usableFrom: m.usableFrom,
    usable,
    notUsableBecause: usable ? null : !m.active ? "Removed." : m.nameCheck === "PENDING" ? "Waiting for CribSpot to check the account name." : m.nameCheck === "REJECTED" ? "CribSpot could not match the account name to you. Add a method in your own name." : `Usable from ${m.usableFrom.toISOString()} (a security wait after a change).`,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

export async function listPayoutMethods(hostId: string) {
  const rows = await prisma.hostPayoutMethod.findMany({ where: { hostId, active: true }, orderBy: { createdAt: "desc" } });
  return rows.map((m) => payoutMethodView(m));
}

export async function addPayoutMethod(req: Request, hostId: string, input: PayoutMethodInput) {
  await checkPassword(hostId, input.password);
  const data: Prisma.HostPayoutMethodUncheckedCreateInput = { hostId, type: input.type as PayoutMethodType, accountName: input.accountName.trim(), usableFrom: new Date() };
  if (input.type === "MPESA") {
    const phone = normaliseKenyanMsisdn(input.mpesaPhone ?? "");
    if (!phone) throw new DomainError("INVALID_PHONE", 400, KENYAN_PHONE_HINT);
    data.mpesaPhone = phone;
  } else {
    const num = (input.accountNumber ?? "").replace(/\s+/g, "");
    if (!/^[0-9A-Za-z-]{6,30}$/.test(num) || !input.bankName?.trim()) throw new DomainError("INVALID_BANK", 400, "Enter the bank name and a valid account number.");
    data.bankName = input.bankName.trim();
    data.bankBranch = input.bankBranch?.trim() || null;
    data.accountNumberEnc = seal(num);
    data.accountLast4 = num.slice(-4);
  }
  const rules = await getRules();
  const hours = rules.payments.payoutCoolingOffHours;
  data.usableFrom = new Date(Date.now() + hours * 3_600_000);
  const prior = await prisma.hostPayoutMethod.count({ where: { hostId, nameCheck: { in: ["APPROVED", "NOT_NEEDED"] } } });
  data.nameCheck = prior ? "NOT_NEEDED" : "PENDING";
  const m = await prisma.hostPayoutMethod.create({ data });
  await auditLog(req, { action: "PAYOUT_METHOD_ADDED", targetType: "HOST_PAYOUT_METHOD", targetId: m.id, metadata: { type: m.type, nameCheck: m.nameCheck, coolingOffHours: hours } });
  const wait = hours ? ` It can be used after ${formatHours(hours)} (a security wait).` : "";
  const check = m.nameCheck === "PENDING" ? " CribSpot will first check that the account name matches you." : "";
  await prisma.$transaction((tx) => enqueue(tx, [{ key: `payout-method:${m.id}:added`, userId: hostId, title: "Payout method added", body: `A ${m.type === "MPESA" ? "M-PESA" : "bank"} payout method was added to your account.${wait}${check}`, link: "/dashboard/lister/payout-methods" }]));
  await emailHost(hostId, "A payout method was added to your CribSpot account", `A ${m.type === "MPESA" ? "M-PESA" : "bank"} payout method in the name of ${m.accountName} was added to your account.${wait}${check}`);
  return payoutMethodView(m);
}

export async function removePayoutMethod(req: Request, hostId: string, id: string, password: string) {
  await checkPassword(hostId, password);
  const m = await prisma.hostPayoutMethod.findFirst({ where: { id, hostId, active: true } });
  if (!m) throw new DomainError("NOT_FOUND", 404, "Payout method not found.");
  if (await prisma.withdrawal.count({ where: { payoutMethodId: id, status: { in: OPEN } } })) throw new DomainError("METHOD_IN_USE", 409, "A withdrawal to this method is still open.");
  await prisma.hostPayoutMethod.update({ where: { id }, data: { active: false } });
  await auditLog(req, { action: "PAYOUT_METHOD_REMOVED", targetType: "HOST_PAYOUT_METHOD", targetId: id, metadata: { type: m.type } });
  await emailHost(hostId, "A payout method was removed from your CribSpot account", `The ${m.type === "MPESA" ? "M-PESA" : "bank"} payout method in the name of ${m.accountName} was removed.`);
}

/** Admin name check of a host's first payout method. */
export async function decideNameCheck(req: Request, id: string, approve: boolean, reason?: string) {
  const { count } = await prisma.hostPayoutMethod.updateMany({ where: { id, nameCheck: "PENDING" }, data: { nameCheck: approve ? "APPROVED" : "REJECTED", nameCheckedById: req.user!.id, nameCheckedAt: new Date() } });
  if (count !== 1) throw new DomainError("ALREADY_DECIDED", 409, "This check is already decided.");
  const m = await prisma.hostPayoutMethod.findUniqueOrThrow({ where: { id } });
  await auditLog(req, { action: approve ? "PAYOUT_NAME_APPROVED" : "PAYOUT_NAME_REJECTED", targetType: "HOST_PAYOUT_METHOD", targetId: id, metadata: { reason: reason ?? null } });
  await prisma.$transaction((tx) => enqueue(tx, [{ key: `payout-method:${id}:check`, userId: m.hostId, title: approve ? "Payout method approved" : "Payout method not approved", body: approve ? "CribSpot checked the account name. You can withdraw to it once any security wait is over." : `CribSpot could not match the account name to you${reason ? `: ${reason}` : ""}. Add a method in your own name.`, link: "/dashboard/lister/payout-methods" }]));
  return payoutMethodView(m);
}

/* ------------------------------------- wallet ------------------------------------- */

/** Earnings tiles, per-booking lines, withdrawals and whether (and why not) the host can withdraw now. */
export async function walletFor(hostId: string) {
  const rules = await getRules();
  const w = (await prisma.hostWallet.findUnique({ where: { hostId } })) ?? { pendingKes: 0, availableKes: 0, inWithdrawalKes: 0, debtKes: 0 };
  const bookings = await prisma.reservation.findMany({
    where: { hostId, collectedViaCribSpot: true, stayPayments: { some: { status: "SUCCESS", disposition: "BOOKING" } } },
    select: { id: true, code: true, status: true, checkIn: true, checkOut: true, totalKes: true, platformFeeKes: true, hostNetKes: true, releaseAt: true, releasedAt: true, listing: { select: { title: true } } },
    orderBy: { checkIn: "desc" },
    take: 200,
  });
  const lines = [];
  let fees = 0;
  for (const b of bookings) {
    const [pending, released, feePending, feeEarned] = await Promise.all([reservationShare(prisma, "2000", b.id), reservationShare(prisma, "2100", b.id), balanceOf(prisma, { code: "2500", reservationId: b.id }), reservationShare(prisma, "4100", b.id)]);
    fees += feePending + feeEarned;
    lines.push({ ...b, pendingKes: pending, releasedKes: released, feeKes: feePending + feeEarned });
  }
  const withdrawals = await prisma.withdrawal.findMany({ where: { hostId }, orderBy: { createdAt: "desc" }, take: 100 });
  const deducted = await chargesDeducted(withdrawals);
  const paidOut = withdrawals.filter((x) => x.status === W.PAID).reduce((s, x) => s + x.amountKes, 0);
  const methods = await prisma.hostPayoutMethod.findMany({ where: { hostId, active: true } });
  const usable = methods.map((m) => payoutMethodView(m)).filter((m) => m.usable);
  const host = await prisma.user.findUniqueOrThrow({ where: { id: hostId }, select: { hostSuspendedAt: true, hostSuspendedUntil: true } });
  const open = withdrawals.filter((x) => OPEN.includes(x.status)).length;
  const min = rules.payments.minWithdrawalKes;
  const blockers: string[] = [];
  if (w.debtKes > 0) blockers.push(`You owe CribSpot ${kes(w.debtKes)} from a refund; it is taken from your next earnings before you can withdraw.`);
  if (isSuspended(host)) blockers.push("Your hosting is suspended, so withdrawals are paused. Contact support.");
  if (open >= rules.payments.maxOpenWithdrawals) blockers.push(rules.payments.maxOpenWithdrawals === 1 ? "You already have a withdrawal in progress." : `You already have ${open} withdrawals in progress (the most allowed).`);
  if (w.availableKes <= 0) blockers.push("Nothing is available to withdraw yet.");
  else if (w.availableKes < min) blockers.push(`The smallest withdrawal is ${kes(min)}; you have ${kes(w.availableKes)} available.`);
  if (!usable.length) blockers.push(methods.length ? "Your payout method is not usable yet (see Payout methods)." : "Add a payout method first.");
  return {
    tiles: { pendingKes: w.pendingKes, availableKes: w.availableKes, inWithdrawalKes: w.inWithdrawalKes, paidOutKes: paidOut, feesKes: fees, debtKes: w.debtKes },
    minWithdrawalKes: min,
    canWithdraw: blockers.length === 0,
    blockers,
    payoutMethods: usable,
    bookings: lines,
    withdrawals: withdrawals.map((x) => withdrawalView(x, deducted.get(x.id) ?? 0)),
  };
}

export function withdrawalView(x: Prisma.WithdrawalGetPayload<object>, chargesDeductedKes = 0) {
  return { id: x.id, amountKes: x.amountKes, status: x.status, provider: x.provider, method: x.methodSnapshot, reference: x.reference, rejectReason: x.rejectReason, createdAt: x.createdAt, paidAt: x.paidAt, cancelledAt: x.cancelledAt, chargesDeductedKes, receivedKes: x.amountKes - chargesDeductedKes };
}
/** H-037 (A-59): charges were deducted from a paid withdrawal when CribSpot did not bear them (no 5000 posting). */
async function chargesDeducted(rows: { id: string; status: W; chargesKes: number | null }[]) {
  const paid = rows.filter((r) => r.status === W.PAID && (r.chargesKes ?? 0) > 0);
  if (!paid.length) return new Map<string, number>();
  const borne = await prisma.ledgerTransaction.findMany({ where: { kind: "WITHDRAWAL_PAID", withdrawalId: { in: paid.map((r) => r.id) }, entries: { some: { account: { code: "5000" } } } }, select: { withdrawalId: true } });
  const borneIds = new Set(borne.map((b) => b.withdrawalId));
  return new Map(paid.filter((r) => !borneIds.has(r.id)).map((r) => [r.id, r.chargesKes ?? 0]));
}

/** CSV statement: every ledger line on the host's earnings accounts. */
export async function statementCsv(hostId: string) {
  const rows = await prisma.$queryRaw<{ createdAt: Date; kind: string; code: string; debitKes: number; creditKes: number; memo: string | null; reservationId: string | null }[]>`
    SELECT e."createdAt", t."kind", a."code", e."debitKes", e."creditKes", t."memo", e."reservationId"
    FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" JOIN "LedgerTransaction" t ON t."id" = e."transactionId"
    WHERE a."hostId" = ${hostId} ORDER BY e."createdAt" ASC LIMIT 20000`;
  const ACC: Record<string, string> = { "2000": "Pending", "2100": "Available", "2200": "In withdrawal", "1300": "Owed to CribSpot" };
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const out = ["Date,Event,Balance,Amount in (KES),Amount out (KES),Note"];
  for (const r of rows) {
    const toHost = r.code === "1300" ? r.debitKes === 0 : r.creditKes > 0; // 1300 is the host's debt
    const amount = r.debitKes || r.creditKes;
    out.push([r.createdAt.toISOString(), r.kind.replace(/_/g, " ").toLowerCase(), ACC[r.code] ?? r.code, toHost ? String(amount) : "", toHost ? "" : String(amount), q(r.memo ?? "")].join(","));
  }
  return out.join("\n") + "\n";
}

/* ----------------------------------- withdrawals ----------------------------------- */

export async function requestWithdrawal(req: Request, hostId: string, input: { amountKes?: number; payoutMethodId: string; password: string }, idempotencyKey: string) {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey ?? "")) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", 400, "Send an Idempotency-Key header (16–128 letters, digits, - or _).");
  const key = `${hostId}:${idempotencyKey}`;
  const prior = await prisma.withdrawal.findUnique({ where: { idempotencyKey: key } });
  if (prior) return { withdrawal: withdrawalView(prior), replay: true };
  await checkPassword(hostId, input.password);
  if ((await prisma.withdrawal.count({ where: { hostId, createdAt: { gt: new Date(Date.now() - 3_600_000) } } })) >= WITHDRAWAL_REQUESTS_PER_HOUR) throw new DomainError("RATE_LIMITED", 429, "Too many withdrawal requests. Try again later.");
  const rules = await getRules();
  const method = await prisma.hostPayoutMethod.findFirst({ where: { id: input.payoutMethodId, hostId } });
  if (!method) throw new DomainError("NOT_FOUND", 404, "Payout method not found.");
  const mv = payoutMethodView(method);
  if (!mv.usable) throw new DomainError("METHOD_NOT_USABLE", 409, mv.notUsableBecause ?? "This payout method cannot be used yet.");
  const host = await prisma.user.findUniqueOrThrow({ where: { id: hostId }, select: { hostSuspendedAt: true, hostSuspendedUntil: true } });
  if (isSuspended(host)) throw new DomainError("HOST_SUSPENDED", 403, "Your hosting is suspended, so withdrawals are paused.");
  try {
    const w = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "HostWallet" ("hostId", "updatedAt") VALUES (${hostId}, now()) ON CONFLICT ("hostId") DO NOTHING`;
      await tx.$executeRaw`SELECT 1 FROM "HostWallet" WHERE "hostId" = ${hostId} FOR UPDATE`;
      const wallet = await tx.hostWallet.findUniqueOrThrow({ where: { hostId } });
      if (wallet.debtKes > 0) throw new DomainError("HOST_IN_DEBT", 409, `You owe CribSpot ${kes(wallet.debtKes)}; it is taken from your next earnings before you can withdraw.`);
      const open = await tx.withdrawal.count({ where: { hostId, status: { in: OPEN } } });
      if (open >= rules.payments.maxOpenWithdrawals) throw new DomainError("WITHDRAWAL_OPEN", 409, "You already have a withdrawal in progress.");
      const amount = input.amountKes ?? wallet.availableKes;
      const min = Math.max(1, rules.payments.minWithdrawalKes);
      if (!Number.isInteger(amount) || amount < min) throw new DomainError("BELOW_MINIMUM", 400, `The smallest withdrawal is ${kes(min)}.`);
      if (amount > wallet.availableKes) throw new DomainError("OVER_AVAILABLE", 400, `You can withdraw at most ${kes(wallet.availableKes)}.`);
      const created = await tx.withdrawal.create({
        data: { hostId, amountKes: amount, payoutMethodId: method.id, methodSnapshot: { type: method.type, accountName: method.accountName, display: mv.display }, idempotencyKey: key, provider: payoutProvider(rules).kind },
      });
      await postTransaction(tx, { kind: "WITHDRAWAL_REQUESTED", idempotencyKey: `withdrawal:${created.id}:request`, withdrawalId: created.id, actorId: hostId, lines: [{ code: "2100", hostId, debit: amount }, { code: "2200", hostId, credit: amount }] });
      await enqueue(tx, [{ key: `withdrawal:${created.id}:requested`, userId: hostId, title: "Withdrawal requested", body: `Your withdrawal of ${kes(amount)} to ${mv.display} is with CribSpot. You will be told when it is paid.`, link: "/dashboard/lister/earnings" }]);
      return created;
    });
    await auditLog(req, { action: "WITHDRAWAL_REQUESTED", targetType: "WITHDRAWAL", targetId: w.id, metadata: { amountKes: w.amountKes } });
    await emailHost(hostId, "Withdrawal requested", `Your withdrawal of ${kes(w.amountKes)} was requested. CribSpot will pay it to your payout method and tell you when it is done.`);
    trackServer("withdrawal_requested", { service: "BNB", userId: hostId, subjectId: w.id }); // W7-5
    return { withdrawal: withdrawalView(w), replay: false };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      const again = await prisma.withdrawal.findUnique({ where: { idempotencyKey: key } });
      if (again) return { withdrawal: withdrawalView(again), replay: true };
    }
    throw ledgerDbError(e) ?? e;
  }
}

async function reverseToAvailable(tx: Tx, w: { id: string; hostId: string; amountKes: number }, kind: string, actorId: string) {
  await postTransaction(tx, { kind, idempotencyKey: `withdrawal:${w.id}:reverse`, withdrawalId: w.id, actorId, lines: [{ code: "2200", hostId: w.hostId, debit: w.amountKes }, { code: "2100", hostId: w.hostId, credit: w.amountKes }] });
}

export async function cancelWithdrawal(req: Request, hostId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.withdrawal.updateMany({ where: { id, hostId, status: W.REQUESTED }, data: { status: W.CANCELLED, cancelledAt: new Date() } });
    if (count !== 1) throw new DomainError("CANNOT_CANCEL", 409, "Only a withdrawal still waiting can be cancelled.");
    const w = await tx.withdrawal.findUniqueOrThrow({ where: { id } });
    await reverseToAvailable(tx, w, "WITHDRAWAL_CANCELLED", hostId);
  });
  await auditLog(req, { action: "WITHDRAWAL_CANCELLED", targetType: "WITHDRAWAL", targetId: id });
  return withdrawalView(await prisma.withdrawal.findUniqueOrThrow({ where: { id } }));
}

/** Admin review: everything needed before sending; the full payout details are decrypted here only, and audited. */
export async function withdrawalReview(req: Request, id: string) {
  const w = await prisma.withdrawal.findUnique({ where: { id } });
  if (!w) throw new DomainError("NOT_FOUND", 404, "Withdrawal not found.");
  const [host, method, wallet] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: w.hostId }, select: { id: true, name: true, email: true, phone: true } }),
    prisma.hostPayoutMethod.findUniqueOrThrow({ where: { id: w.payoutMethodId } }),
    prisma.hostWallet.findUnique({ where: { hostId: w.hostId } }),
  ]);
  const sources = await prisma.reservation.findMany({ where: { hostId: w.hostId, collectedViaCribSpot: true, releasedAt: { not: null } }, select: { id: true, code: true, checkIn: true, hostNetKes: true, releasedAt: true, listing: { select: { title: true } } }, orderBy: { releasedAt: "desc" }, take: 20 });
  await auditLog(req, { action: "PAYOUT_DETAILS_VIEWED", targetType: "WITHDRAWAL", targetId: id, metadata: { hostId: w.hostId } });
  const rules = await getRules();
  return {
    withdrawal: withdrawalView(w),
    host,
    payoutMethod: {
      type: method.type,
      accountName: method.accountName,
      mpesaPhone: method.mpesaPhone,
      bankName: method.bankName,
      bankBranch: method.bankBranch,
      accountNumber: method.accountNumberEnc ? open(method.accountNumberEnc) : null,
      lastChangedAt: method.updatedAt,
      addedAt: method.createdAt,
      nameCheck: method.nameCheck,
    },
    balances: { availableKes: wallet?.availableKes ?? 0, inWithdrawalKes: wallet?.inWithdrawalKes ?? 0, pendingKes: wallet?.pendingKes ?? 0, debtKes: wallet?.debtKes ?? 0 },
    sourceBookings: sources,
    cribspotBearsMpesaCharges: rules.payments.cribspotBearsMpesaCharges,
  };
}

export async function markWithdrawalPaid(req: Request, id: string, input: { reference: string; amountSentKes: number; sentAt: string; chargesKes?: number; confirm: boolean }) {
  const adminId = req.user!.id;
  if (input.confirm !== true) throw new DomainError("CONFIRMATION_REQUIRED", 400, "Tick the confirmation after checking the details.");
  const rules = await getRules();
  const charges = input.chargesKes ?? 0;
  const bears = rules.payments.cribspotBearsMpesaCharges;
  const w = await prisma
    .$transaction(async (tx) => {
      const cur = await tx.withdrawal.findUnique({ where: { id } });
      if (!cur) throw new DomainError("NOT_FOUND", 404, "Withdrawal not found.");
      if (cur.hostId === adminId) throw new DomainError("SELF_PROCESSING", 403, "You cannot process a withdrawal to your own account.");
      if (!OPEN.includes(cur.status)) throw new DomainError("NOT_OPEN", 409, "This withdrawal is no longer open.");
      const expected = bears ? cur.amountKes : cur.amountKes - charges;
      if (input.amountSentKes !== expected) throw new DomainError("AMOUNT_MISMATCH", 400, `The amount sent must be ${kes(expected)}.`);
      const { count } = await tx.withdrawal.updateMany({
        where: { id, status: { in: OPEN } },
        data: { status: W.PAID, reference: input.reference, amountSentKes: bears ? input.amountSentKes : cur.amountKes, chargesKes: charges, sentAt: new Date(input.sentAt), processedById: adminId, paidAt: new Date() },
      });
      if (count !== 1) throw new DomainError("NOT_OPEN", 409, "This withdrawal is no longer open.");
      await postTransaction(tx, {
        kind: "WITHDRAWAL_PAID",
        idempotencyKey: `withdrawal:${id}:paid`,
        withdrawalId: id,
        actorId: adminId,
        memo: `Reference ${input.reference}`,
        lines: [{ code: "2200", hostId: cur.hostId, debit: cur.amountKes }, { code: "1100", credit: cur.amountKes }, ...(charges && bears ? [{ code: "5000" as const, debit: charges }, { code: "1200" as const, credit: charges }] : [])],
      });
      await enqueue(tx, [{ key: `withdrawal:${id}:paid`, userId: cur.hostId, title: "Withdrawal paid", body: `CribSpot paid your withdrawal of ${kes(cur.amountKes)} (reference ${input.reference}).${chargesText(bears, charges, cur.amountKes)}`, link: "/dashboard/lister/earnings" }]);
      return cur;
    })
    .catch((e) => {
      if ((e as { code?: string }).code === "P2002") throw new DomainError("DUPLICATE_REFERENCE", 409, "This reference is already recorded on another payout.");
      throw ledgerDbError(e) ?? e;
    });
  await auditLog(req, { action: "WITHDRAWAL_MARKED_PAID", targetType: "WITHDRAWAL", targetId: id, metadata: { amountKes: w.amountKes, chargesKes: charges, hostId: w.hostId } });
  await emailHost(w.hostId, "Your CribSpot withdrawal was paid", `CribSpot paid your withdrawal of ${kes(w.amountKes)} (reference ${input.reference}).${chargesText(bears, charges, w.amountKes)}`);
  return withdrawalView(await prisma.withdrawal.findUniqueOrThrow({ where: { id } }));
}

export async function rejectWithdrawal(req: Request, id: string, reason: string) {
  const adminId = req.user!.id;
  const w = await prisma.$transaction(async (tx) => {
    const { count } = await tx.withdrawal.updateMany({ where: { id, status: { in: [W.REQUESTED, W.APPROVED] } }, data: { status: W.REJECTED, rejectReason: reason, processedById: adminId } });
    if (count !== 1) throw new DomainError("NOT_OPEN", 409, "This withdrawal is no longer open.");
    const cur = await tx.withdrawal.findUniqueOrThrow({ where: { id } });
    await reverseToAvailable(tx, cur, "WITHDRAWAL_REJECTED", adminId);
    await enqueue(tx, [{ key: `withdrawal:${id}:rejected`, userId: cur.hostId, title: "Withdrawal not paid", body: `CribSpot did not pay your withdrawal of ${kes(cur.amountKes)}: ${reason} The money is available again.`, link: "/dashboard/lister/earnings" }]);
    return cur;
  });
  await auditLog(req, { action: "WITHDRAWAL_REJECTED", targetType: "WITHDRAWAL", targetId: id, metadata: { reason, amountKes: w.amountKes } });
  await emailHost(w.hostId, "Your CribSpot withdrawal was not paid", `CribSpot did not pay your withdrawal of ${kes(w.amountKes)}: ${reason} The money is available to withdraw again.`);
  return withdrawalView(await prisma.withdrawal.findUniqueOrThrow({ where: { id } }));
}
