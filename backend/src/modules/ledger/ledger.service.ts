// backend/src/modules/ledger/ledger.service.ts — W6 (A-55, spec §4): the double-entry ledger.
//
// `postTransaction()` is the ONLY writer of LedgerTransaction / LedgerEntry. It runs inside the caller's DB
// transaction, refuses unbalanced or malformed postings before touching the database, nets lines per account,
// creates sub-accounts on demand and is idempotent by key. The database backs every rule (migration
// 20261206100000_ledger): entries are append-only, each transaction balances at commit, and the AFTER INSERT
// trigger keeps account balances and HostWallet rows — whose CHECKs refuse any negative host or liability balance.
import { LedgerNormal, Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { logger } from "../../lib/logger";
import { recordLedgerInvariant } from "../../lib/observability/metrics";

type Tx = Prisma.TransactionClient;

/** The chart of accounts (spec §4). */
export const CHART = {
  "1000": { name: "M-PESA collection account — cash (1100 + 1200)", normal: LedgerNormal.DEBIT, scope: "single" },
  "1100": { name: "Guest funds held", normal: LedgerNormal.DEBIT, scope: "single" },
  "1200": { name: "CribSpot operating cash", normal: LedgerNormal.DEBIT, scope: "single" },
  "1300": { name: "Host receivable — negative balances", normal: LedgerNormal.DEBIT, scope: "host" },
  "2000": { name: "Host earnings pending", normal: LedgerNormal.CREDIT, scope: "host" },
  "2100": { name: "Host earnings available", normal: LedgerNormal.CREDIT, scope: "host" },
  "2200": { name: "Host withdrawals in progress", normal: LedgerNormal.CREDIT, scope: "host" },
  "2300": { name: "Guest refunds payable", normal: LedgerNormal.CREDIT, scope: "reservation" },
  "2400": { name: "Suspense — unmatched, late or duplicate guest payments", normal: LedgerNormal.CREDIT, scope: "single" },
  "2500": { name: "Fee pending", normal: LedgerNormal.CREDIT, scope: "reservation" },
  "4000": { name: "Revenue — listing packages", normal: LedgerNormal.CREDIT, scope: "single" },
  "4100": { name: "Revenue — processing fees", normal: LedgerNormal.CREDIT, scope: "single" },
  "5000": { name: "Expense — M-PESA charges (refunds, payouts)", normal: LedgerNormal.DEBIT, scope: "single" },
} as const;
export type AccountCode = keyof typeof CHART;
/** Guest money the 1100 balance must equal (spec §4 rule). */
export const GUEST_FUND_LIABILITIES: AccountCode[] = ["2000", "2100", "2200", "2300", "2400", "2500"];

export type AccountRef = { code: AccountCode; hostId?: string; reservationId?: string };
export type Line = AccountRef & { debit?: number; credit?: number; /** tags the entry (e.g. per-booking lines on a host account) */ forReservationId?: string };
export type Posting = {
  kind: string;
  memo?: string;
  idempotencyKey?: string;
  reservationId?: string;
  stayPaymentId?: string;
  paymentId?: string;
  withdrawalId?: string;
  refundPayoutId?: string;
  actorId?: string | null;
  lines: Line[];
};

export function accountKey(ref: AccountRef): string {
  const scope = CHART[ref.code].scope;
  if (scope === "host") {
    if (!ref.hostId) throw new DomainError("LEDGER_ACCOUNT_INVALID", 500, `Account ${ref.code} needs a host.`);
    return `${ref.code}:${ref.hostId}`;
  }
  if (scope === "reservation") {
    if (!ref.reservationId) throw new DomainError("LEDGER_ACCOUNT_INVALID", 500, `Account ${ref.code} needs a reservation.`);
    return `${ref.code}:${ref.reservationId}`;
  }
  return ref.code;
}

/** Finds or creates the account (race-safe: INSERT … ON CONFLICT DO NOTHING). */
export async function ensureAccount(tx: Tx, ref: AccountRef): Promise<string> {
  const key = accountKey(ref);
  const found = await tx.ledgerAccount.findUnique({ where: { key }, select: { id: true } });
  if (found) return found.id;
  const c = CHART[ref.code];
  const id = c.scope === "single" ? `ledger_${ref.code}` : `ledger_${key.replace(":", "_")}`;
  const hostId = c.scope === "host" ? ref.hostId! : null;
  const reservationId = c.scope === "reservation" ? ref.reservationId! : null;
  await tx.$executeRaw`INSERT INTO "LedgerAccount" ("id", "key", "code", "name", "normal", "hostId", "reservationId", "updatedAt")
    VALUES (${id}, ${key}, ${ref.code}, ${c.name}, ${c.normal}::"LedgerNormal", ${hostId}, ${reservationId}, now()) ON CONFLICT ("key") DO NOTHING`;
  return (await tx.ledgerAccount.findUniqueOrThrow({ where: { key }, select: { id: true } })).id;
}

/** Validates a posting without the database: whole, non-negative KES on exactly one side, balanced. */
export function checkPosting(p: Posting) {
  if (!p.lines.length) throw new DomainError("LEDGER_UNBALANCED", 500, "A ledger transaction needs entries.");
  let debit = 0;
  let credit = 0;
  for (const l of p.lines) {
    const d = l.debit ?? 0;
    const c = l.credit ?? 0;
    if (!Number.isInteger(d) || !Number.isInteger(c) || d < 0 || c < 0 || (d > 0 && c > 0)) throw new DomainError("LEDGER_INVALID_LINE", 500, "Each ledger line is a whole, non-negative debit or credit.");
    if (!(l.code in CHART)) throw new DomainError("LEDGER_ACCOUNT_INVALID", 500, `Unknown account ${String(l.code)}.`);
    debit += d;
    credit += c;
  }
  if (debit !== credit) throw new DomainError("LEDGER_UNBALANCED", 500, `The ledger transaction does not balance (debits ${debit}, credits ${credit}).`);
}

/**
 * Posts one balanced transaction inside the caller's transaction. Lines on the same account (and booking tag)
 * are netted; zero lines are dropped. With an idempotency key, a second call returns the first posting.
 */
export async function postTransaction(tx: Tx, p: Posting): Promise<{ id: string; replay: boolean } | null> {
  checkPosting(p);
  if (p.idempotencyKey) {
    const prior = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: p.idempotencyKey }, select: { id: true } });
    if (prior) return { id: prior.id, replay: true };
  }
  const net = new Map<string, { ref: AccountRef; amount: number; tag?: string }>();
  for (const l of p.lines) {
    const key = `${accountKey(l)}|${l.forReservationId ?? ""}`;
    const cur = net.get(key) ?? { ref: { code: l.code, hostId: l.hostId, reservationId: l.reservationId }, amount: 0, tag: l.forReservationId };
    cur.amount += (l.debit ?? 0) - (l.credit ?? 0);
    net.set(key, cur);
  }
  const rows = [...net.values()].filter((n) => n.amount !== 0);
  if (!rows.length) return null; // nothing moves (e.g. a KES 0 booking)
  const t = await tx.ledgerTransaction.create({
    data: {
      kind: p.kind,
      memo: p.memo ?? null,
      idempotencyKey: p.idempotencyKey ?? null,
      reservationId: p.reservationId ?? null,
      stayPaymentId: p.stayPaymentId ?? null,
      paymentId: p.paymentId ?? null,
      withdrawalId: p.withdrawalId ?? null,
      refundPayoutId: p.refundPayoutId ?? null,
      actorId: p.actorId ?? null,
    },
    select: { id: true },
  });
  // Credits first, then debits: a host transfer (Dr 2100 → Cr 2200) checks the available balance on the debit.
  rows.sort((a, b) => a.amount - b.amount);
  for (const r of rows) {
    const accountId = await ensureAccount(tx, r.ref);
    await tx.ledgerEntry.create({
      data: {
        transactionId: t.id,
        accountId,
        debitKes: r.amount > 0 ? r.amount : 0,
        creditKes: r.amount < 0 ? -r.amount : 0,
        reservationId: r.tag ?? r.ref.reservationId ?? p.reservationId ?? null,
        hostId: r.ref.hostId ?? null,
      },
    });
  }
  return { id: t.id, replay: false };
}

/** Maps the database's guard errors to domain errors (negative balance → 409). */
export function ledgerDbError(err: unknown): DomainError | null {
  const msg = String((err as { message?: string })?.message ?? "");
  if (/LedgerAccount_no_negative_balance|HostWallet_non_negative/.test(msg)) return new DomainError("INSUFFICIENT_BALANCE", 409, "There is not enough balance for this.");
  if (/LEDGER_UNBALANCED/.test(msg)) return new DomainError("LEDGER_UNBALANCED", 500, "The ledger transaction does not balance.");
  if (/LEDGER_APPEND_ONLY/.test(msg)) return new DomainError("LEDGER_APPEND_ONLY", 500, "Ledger entries cannot be changed.");
  return null;
}

/* ------------------------------------ reading ------------------------------------ */

export async function balanceOf(tx: Tx | typeof prisma, ref: AccountRef): Promise<number> {
  const a = await tx.ledgerAccount.findUnique({ where: { key: accountKey(ref) }, select: { balanceKes: true } });
  return a?.balanceKes ?? 0;
}

/** Sum of a code across all its sub-accounts (normal direction). */
export async function codeTotal(tx: Tx | typeof prisma, code: AccountCode): Promise<number> {
  const r = await tx.ledgerAccount.aggregate({ where: { code }, _sum: { balanceKes: true } });
  return r._sum.balanceKes ?? 0;
}

/**
 * Net movement on a host account tagged with one booking (normal direction: credit-normal → credits − debits).
 * Used to find a booking's pending host share and pending fee.
 */
export async function reservationShare(tx: Tx | typeof prisma, code: AccountCode, reservationId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ d: bigint | null; c: bigint | null }[]>`
    SELECT SUM(e."debitKes") AS d, SUM(e."creditKes") AS c FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
    WHERE a."code" = ${code} AND e."reservationId" = ${reservationId}`;
  const d = Number(rows[0]?.d ?? 0);
  const c = Number(rows[0]?.c ?? 0);
  return CHART[code].normal === LedgerNormal.CREDIT ? c - d : d - c;
}

/* ------------------------------ nightly invariant check ------------------------------ */

export type InvariantReport = {
  ok: boolean;
  checkedAt: string;
  cash: { guestFunds: number; liabilities: number; operating: number };
  issues: string[];
};

/**
 * The ledger's invariants (spec §4): every transaction sums to 0; every account's cached balance equals its
 * entries; every HostWallet equals its host accounts; 1100 = 2000 + 2100 + 2200 + 2300 + 2400 + 2500.
 */
export async function checkLedgerInvariants(): Promise<InvariantReport> {
  const issues: string[] = [];
  const unbalanced = await prisma.$queryRaw<{ id: string; diff: bigint }[]>`
    SELECT "transactionId" AS id, SUM("debitKes") - SUM("creditKes") AS diff FROM "LedgerEntry" GROUP BY "transactionId" HAVING SUM("debitKes") <> SUM("creditKes") LIMIT 20`;
  for (const u of unbalanced) issues.push(`Transaction ${u.id} is off by ${Number(u.diff)}.`);

  const drift = await prisma.$queryRaw<{ key: string; cached: number; actual: bigint }[]>`
    SELECT a."key", a."balanceKes" AS cached,
      COALESCE(SUM(CASE WHEN a."normal" = 'CREDIT' THEN e."creditKes" - e."debitKes" ELSE e."debitKes" - e."creditKes" END), 0) AS actual
    FROM "LedgerAccount" a LEFT JOIN "LedgerEntry" e ON e."accountId" = a."id"
    GROUP BY a."id" HAVING a."balanceKes" <> COALESCE(SUM(CASE WHEN a."normal" = 'CREDIT' THEN e."creditKes" - e."debitKes" ELSE e."debitKes" - e."creditKes" END), 0) LIMIT 20`;
  for (const d of drift) issues.push(`Account ${d.key}: cached ${d.cached}, entries ${Number(d.actual)}.`);

  const wallets = await prisma.$queryRaw<{ hostId: string; p: number; a: number; w: number; d: number; ep: bigint; ea: bigint; ew: bigint; ed: bigint }[]>`
    WITH acc AS (
      SELECT "hostId",
        SUM(CASE WHEN "code" = '2000' THEN "balanceKes" ELSE 0 END) AS ep,
        SUM(CASE WHEN "code" = '2100' THEN "balanceKes" ELSE 0 END) AS ea,
        SUM(CASE WHEN "code" = '2200' THEN "balanceKes" ELSE 0 END) AS ew,
        SUM(CASE WHEN "code" = '1300' THEN "balanceKes" ELSE 0 END) AS ed
      FROM "LedgerAccount" WHERE "hostId" IS NOT NULL GROUP BY "hostId")
    SELECT COALESCE(w."hostId", acc."hostId") AS "hostId", COALESCE(w."pendingKes", 0) AS p, COALESCE(w."availableKes", 0) AS a, COALESCE(w."inWithdrawalKes", 0) AS w, COALESCE(w."debtKes", 0) AS d,
      COALESCE(acc.ep, 0) AS ep, COALESCE(acc.ea, 0) AS ea, COALESCE(acc.ew, 0) AS ew, COALESCE(acc.ed, 0) AS ed
    FROM "HostWallet" w FULL OUTER JOIN acc ON acc."hostId" = w."hostId"
    WHERE COALESCE(w."pendingKes", 0) <> COALESCE(acc.ep, 0) OR COALESCE(w."availableKes", 0) <> COALESCE(acc.ea, 0)
       OR COALESCE(w."inWithdrawalKes", 0) <> COALESCE(acc.ew, 0) OR COALESCE(w."debtKes", 0) <> COALESCE(acc.ed, 0) LIMIT 20`;
  for (const w of wallets) issues.push(`Wallet of host ${w.hostId} differs from its accounts (pending ${w.p}/${Number(w.ep)}, available ${w.a}/${Number(w.ea)}, in withdrawal ${w.w}/${Number(w.ew)}, debt ${w.d}/${Number(w.ed)}).`);

  const guestFunds = await codeTotal(prisma, "1100");
  let liabilities = 0;
  for (const c of GUEST_FUND_LIABILITIES) liabilities += await codeTotal(prisma, c);
  if (guestFunds !== liabilities) issues.push(`Guest funds held (1100) KES ${guestFunds} ≠ host and guest liabilities (2000–2500) KES ${liabilities}.`);
  const operating = await codeTotal(prisma, "1200");
  return { ok: issues.length === 0, checkedAt: new Date().toISOString(), cash: { guestFunds, liabilities, operating }, issues };
}

/** Nightly job: on a mismatch, every super admin is notified and an audit entry is written (once per run). */
export async function runLedgerInvariantJob(): Promise<InvariantReport> {
  const report = await checkLedgerInvariants();
  recordLedgerInvariant(report.ok, report.issues.length); // W7-4: readiness and /api/metrics
  if (report.ok) {
    logger.info({ guestFunds: report.cash.guestFunds }, "[ledger] invariants hold");
    return report;
  }
  logger.error({ issues: report.issues.length }, "[ledger] INVARIANT MISMATCH");
  const admins = await prisma.user.findMany({ where: { role: "SUPER_ADMIN", isBanned: false }, select: { id: true } });
  await prisma.$transaction(async (tx) => {
    await tx.auditLog.create({ data: { actorId: null, action: "LEDGER_INVARIANT_FAILED", targetType: "LEDGER", targetId: "ledger", metadata: { issues: report.issues, cash: report.cash } as Prisma.InputJsonValue } });
    if (admins.length)
      await tx.notification.createMany({
        data: admins.map((a) => ({ userId: a.id, title: "Ledger check failed", body: `The nightly ledger check found ${report.issues.length} problem${report.issues.length === 1 ? "" : "s"}. Open Finance → Ledger.`, link: "/dashboard/super/finance/ledger" })),
      });
  });
  return report;
}
