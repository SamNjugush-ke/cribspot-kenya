// backend/src/modules/finance/finance.queries.ts — W6 (A-55, spec §4, OD-6): read-only views for the admin Finance
// area: the revenue / guest-funds summary, the chart of accounts with balances and entries, collections, the daily
// reconciliation, and CSV exports. CribSpot revenue (4000 packages, 4100 fees) is always reported apart from guest
// funds held (1100 and 2xxx).
import prisma from "../../utils/prisma";
import { CHART, codeTotal, checkLedgerInvariants, GUEST_FUND_LIABILITIES, type AccountCode } from "../ledger/ledger.service";
import { maskKenyanPhone } from "../../lib/phone";

const CODES = Object.keys(CHART) as AccountCode[];

export async function financeSummary() {
  const totals = Object.fromEntries(await Promise.all(CODES.map(async (c) => [c, await codeTotal(prisma, c)] as const))) as Record<AccountCode, number>;
  const packagesAllTime = (await prisma.payment.aggregate({ where: { status: "SUCCESS" }, _sum: { amount: true } }))._sum.amount ?? 0;
  const liabilities = GUEST_FUND_LIABILITIES.reduce((s, c) => s + totals[c], 0);
  return {
    revenue: { packagesKes: packagesAllTime, packagesSinceLedgerKes: totals["4000"], feesKes: totals["4100"], totalKes: packagesAllTime + totals["4100"] },
    expenses: { mpesaChargesKes: totals["5000"] },
    guestFunds: { heldKes: totals["1100"], pendingHostKes: totals["2000"], availableHostKes: totals["2100"], inWithdrawalKes: totals["2200"], refundsPayableKes: totals["2300"], suspenseKes: totals["2400"], feePendingKes: totals["2500"], liabilitiesKes: liabilities },
    cash: { guestFundsKes: totals["1100"], operatingKes: totals["1200"], tillKes: totals["1100"] + totals["1200"] },
    hostDebtKes: totals["1300"],
    balanced: totals["1100"] === liabilities,
  };
}

/** Chart of accounts: one row per code with its total and how many sub-accounts it has. */
export async function chartOfAccounts() {
  const rows = await prisma.ledgerAccount.groupBy({ by: ["code"], _sum: { balanceKes: true }, _count: { _all: true } });
  return CODES.map((code) => {
    const r = rows.find((x) => x.code === code);
    const total = code === "1000" ? 0 : (r?._sum.balanceKes ?? 0);
    return { code, name: CHART[code].name, normal: CHART[code].normal, scope: CHART[code].scope, balanceKes: total, accounts: r?._count._all ?? 0 };
  }).map((a) => (a.code === "1000" ? { ...a, balanceKes: (rows.find((x) => x.code === "1100")?._sum.balanceKes ?? 0) + (rows.find((x) => x.code === "1200")?._sum.balanceKes ?? 0) } : a));
}

/** Sub-accounts of a code (per host / per booking), largest first. */
export async function subAccounts(code: AccountCode) {
  const accts = await prisma.ledgerAccount.findMany({ where: { code }, orderBy: { balanceKes: "desc" }, take: 200 });
  const hosts = await prisma.user.findMany({ where: { id: { in: accts.map((a) => a.hostId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
  const res = await prisma.reservation.findMany({ where: { id: { in: accts.map((a) => a.reservationId).filter(Boolean) as string[] } }, select: { id: true, code: true } });
  return accts.map((a) => ({ key: a.key, code: a.code, name: a.name, balanceKes: a.balanceKes, host: hosts.find((h) => h.id === a.hostId) ?? null, reservation: res.find((r) => r.id === a.reservationId) ?? null }));
}

/** Entries of one account (by key) or of every account with a code, newest first. */
export async function accountEntries(keyOrCode: string, page = 1) {
  const where = keyOrCode.includes(":") ? { account: { key: keyOrCode } } : { account: { code: keyOrCode } };
  const [rows, total] = await Promise.all([
    prisma.ledgerEntry.findMany({ where, include: { transaction: true, account: { select: { key: true, code: true } } }, orderBy: { createdAt: "desc" }, take: 100, skip: (page - 1) * 100 }),
    prisma.ledgerEntry.count({ where }),
  ]);
  return {
    total,
    entries: rows.map((e) => ({ id: e.id, at: e.createdAt, account: e.account.key, debitKes: e.debitKes, creditKes: e.creditKes, kind: e.transaction.kind, memo: e.transaction.memo, transactionId: e.transactionId, reservationId: e.reservationId })),
  };
}

/**
 * W6c: what M-PESA itself answered for one attempt, for support (never shown to guests): the answer to the STK push,
 * any provisional failure inside the prompt window, and the final result code and text with where it came from.
 */
function mpesaResults(p: { stkResponseCode: string | null; stkResponseDesc: string | null; earlyResultCode: number | null; earlyResultDesc: string | null; earlyResultAt: Date | null; resultCode: number | null; resultDesc: string | null; resultVia: string | null }) {
  return {
    stkResponse: p.stkResponseCode === null && p.stkResponseDesc === null ? null : { code: p.stkResponseCode, description: p.stkResponseDesc },
    early: p.earlyResultCode === null ? null : { code: p.earlyResultCode, description: p.earlyResultDesc, at: p.earlyResultAt },
    result: p.resultCode === null && p.resultDesc === null ? null : { code: p.resultCode, description: p.resultDesc, via: p.resultVia },
  };
}

export async function collections(status?: "PENDING" | "SUCCESS" | "FAILED" | "EXPIRED", disposition?: "BOOKING" | "SUSPENSE", page = 1) {
  const where = { ...(status ? { status } : {}), ...(disposition ? { disposition } : {}) };
  const [rows, total] = await Promise.all([
    prisma.stayPayment.findMany({ where, include: { reservation: { select: { id: true, code: true, status: true, totalKes: true, listing: { select: { title: true } } } } }, orderBy: { createdAt: "desc" }, take: 50, skip: (page - 1) * 50 }),
    prisma.stayPayment.count({ where }),
  ]);
  return { total, rows: rows.map((p) => ({ id: p.id, status: p.status, amountKes: p.amountKes, callbackAmountKes: p.callbackAmountKes, receipt: p.receipt, phone: maskKenyanPhone(p.phone), disposition: p.disposition, suspenseReason: p.suspenseReason, failureReason: p.failureReason, mpesa: mpesaResults(p), createdAt: p.createdAt, completedAt: p.completedAt, reservation: p.reservation })) };
}

/** Nairobi calendar day → [start, end) instants. */
function nairobiDay(ymd: string) {
  const start = new Date(`${ymd}T00:00:00+03:00`);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/**
 * Daily reconciliation (spec §4): movements of guest funds held (1100) on a Nairobi day, by kind:
 * collected − refunded − paid out − fee revenue (± other transfers) = change in held. The till (1000) is
 * 1100 + 1200; an admin compares it with the M-PESA statement.
 */
export async function reconciliation(ymd: string) {
  const { start, end } = nairobiDay(ymd);
  const sum = async (from: Date | null, to: Date) => {
    const rows = await prisma.$queryRaw<{ kind: string; d: bigint | null; c: bigint | null }[]>`
      SELECT t."kind", SUM(e."debitKes") AS d, SUM(e."creditKes") AS c
      FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" JOIN "LedgerTransaction" t ON t."id" = e."transactionId"
      WHERE a."code" = '1100' AND e."createdAt" < ${to} AND (${from}::timestamp IS NULL OR e."createdAt" >= ${from})
      GROUP BY t."kind"`;
    return rows.map((r) => ({ kind: r.kind, in: Number(r.d ?? 0), out: Number(r.c ?? 0) }));
  };
  const day = await sum(start, end);
  const by = (kinds: string[], side: "in" | "out") => day.filter((r) => kinds.includes(r.kind)).reduce((s, r) => s + r[side], 0);
  const collected = by(["STAY_PAYMENT_COLLECTED", "STAY_PAYMENT_SUSPENSE"], "in");
  const refunded = by(["REFUND_PAID"], "out");
  const paidOut = by(["WITHDRAWAL_PAID"], "out");
  const feeRevenue = by(["EARNINGS_RELEASED"], "out");
  const net = day.reduce((s, r) => s + r.in - r.out, 0);
  const other = net - (collected - refunded - paidOut - feeRevenue);
  const before = (await sum(null, start)).reduce((s, r) => s + r.in - r.out, 0);
  const operatingRows = await prisma.$queryRaw<{ b: bigint | null }[]>`
    SELECT SUM(e."debitKes" - e."creditKes") AS b FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" WHERE a."code" = '1200' AND e."createdAt" < ${end}`;
  const operating = Number(operatingRows[0]?.b ?? 0);
  return {
    date: ymd,
    openingHeldKes: before,
    collectedKes: collected,
    refundedKes: refunded,
    paidOutKes: paidOut,
    feeRevenueKes: feeRevenue,
    otherTransfersKes: other,
    closingHeldKes: before + net,
    operatingCashKes: operating,
    tillKes: before + net + operating,
    byKind: day,
    invariant: await checkLedgerInvariants(),
  };
}

/* ------------------------------------ CSV ------------------------------------ */

const q = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (header: string[], rows: unknown[][]) => [header.join(","), ...rows.map((r) => r.map(q).join(","))].join("\n") + "\n";

export async function exportCsv(kind: "ledger" | "collections" | "refunds" | "withdrawals" | "summary") {
  if (kind === "summary") {
    const s = await financeSummary();
    return csv(["Group", "Item", "KES"], [
      ["CribSpot revenue", "Packages (all time)", s.revenue.packagesKes],
      ["CribSpot revenue", "Processing fees earned", s.revenue.feesKes],
      ["CribSpot revenue", "Total", s.revenue.totalKes],
      ["CribSpot expenses", "M-PESA charges", s.expenses.mpesaChargesKes],
      ["Guest funds held (not revenue)", "Held (1100)", s.guestFunds.heldKes],
      ["Guest funds held (not revenue)", "Host earnings pending (2000)", s.guestFunds.pendingHostKes],
      ["Guest funds held (not revenue)", "Host earnings available (2100)", s.guestFunds.availableHostKes],
      ["Guest funds held (not revenue)", "Host withdrawals in progress (2200)", s.guestFunds.inWithdrawalKes],
      ["Guest funds held (not revenue)", "Guest refunds payable (2300)", s.guestFunds.refundsPayableKes],
      ["Guest funds held (not revenue)", "Suspense (2400)", s.guestFunds.suspenseKes],
      ["Guest funds held (not revenue)", "Fee pending (2500)", s.guestFunds.feePendingKes],
      ["Host debt", "Host receivable (1300)", s.hostDebtKes],
    ]);
  }
  if (kind === "ledger") {
    const rows = await prisma.ledgerEntry.findMany({ include: { transaction: true, account: true }, orderBy: { createdAt: "asc" }, take: 100_000 });
    return csv(["Date", "Transaction", "Kind", "Account", "Account name", "Debit KES", "Credit KES", "Booking", "Memo"], rows.map((e) => [e.createdAt, e.transactionId, e.transaction.kind, e.account.key, e.account.name, e.debitKes, e.creditKes, e.reservationId, e.transaction.memo]));
  }
  if (kind === "collections") {
    const rows = await prisma.stayPayment.findMany({ include: { reservation: { select: { code: true } } }, orderBy: { createdAt: "asc" }, take: 100_000 });
    return csv(["Date", "Booking", "Status", "Amount KES", "Amount received KES", "Receipt", "Disposition", "Reason", "M-PESA result code", "M-PESA result text", "Result from", "Early (provisional) code"], rows.map((p) => [p.createdAt, p.reservation.code, p.status, p.amountKes, p.callbackAmountKes, p.receipt, p.disposition, p.suspenseReason ?? p.failureReason, p.resultCode, p.resultDesc, p.resultVia, p.earlyResultCode]));
  }
  if (kind === "refunds") {
    const rows = await prisma.refundPayout.findMany({ orderBy: { createdAt: "asc" }, take: 100_000 });
    return csv(["Date", "Source", "Status", "Amount KES", "Sent KES", "Charges KES", "Reference", "Paid at", "Reason"], rows.map((r) => [r.createdAt, r.source, r.status, r.amountKes, r.amountSentKes, r.chargesKes, r.reference, r.paidAt, r.reason]));
  }
  const rows = await prisma.withdrawal.findMany({ orderBy: { createdAt: "asc" }, take: 100_000 });
  return csv(["Date", "Host", "Status", "Amount KES", "Sent KES", "Charges KES", "Reference", "Paid at"], rows.map((w) => [w.createdAt, w.hostId, w.status, w.amountKes, w.amountSentKes, w.chargesKes, w.reference, w.paidAt]));
}
