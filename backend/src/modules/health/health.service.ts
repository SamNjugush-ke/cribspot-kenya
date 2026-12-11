// backend/src/modules/health/health.service.ts — W7-4 (T-123): readiness in plain words and the metrics scrape.
//
// Ready = the database answers, the scheduler is alive (the every-minute BnB timers job started recently), the
// ledger invariant holds, the notification outbox is not stuck, and the M-PESA reconcile job runs. Only a database
// failure, a dead scheduler or a failed ledger check make the API "not ready" (503); a backlog is a warning.
import { OutboxStatus, WithdrawalStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { checkLedgerInvariants } from "../ledger/ledger.service";
import { jobs, ledgerInvariant, recordLedgerInvariant, renderMetrics } from "../../lib/observability/metrics";

export type CheckStatus = "ok" | "warn" | "fail";
export type Check = { key: string; label: string; status: CheckStatus; message: string; value?: number | string | null };
const MIN = 60_000;
const BOOT_GRACE_MS = 3 * MIN;

function jobCheck(key: string, job: string, label: string, freshMs: number, failWhenStale: boolean): Check {
  const s = jobs.get(job);
  const age = s ? Date.now() - s.lastStart.getTime() : null;
  if (age === null) {
    const starting = process.uptime() * 1000 < BOOT_GRACE_MS;
    return { key, label, status: starting ? "ok" : failWhenStale ? "fail" : "warn", message: starting ? "Starting up; the first run is due shortly." : "It has not run since the server started.", value: null };
  }
  if (s!.lastOk === false) return { key, label, status: "warn", message: `The last run failed (${s!.lastError ?? "error"}). It runs again on schedule.`, value: s!.lastStart.toISOString() };
  if (age > freshMs) return { key, label, status: failWhenStale ? "fail" : "warn", message: `Last run ${Math.round(age / MIN)} minutes ago; it should run more often.`, value: s!.lastStart.toISOString() };
  return { key, label, status: "ok", message: `Last run ${age < MIN ? "under a minute" : `${Math.round(age / MIN)} minutes`} ago.`, value: s!.lastStart.toISOString() };
}

export async function readiness(): Promise<{ ready: boolean; status: CheckStatus; checks: Check[] }> {
  const checks: Check[] = [];
  let dbOk = true;
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.push({ key: "database", label: "Database", status: "ok", message: "Answering." });
  } catch {
    dbOk = false;
    checks.push({ key: "database", label: "Database", status: "fail", message: "Not answering." });
  }
  checks.push(jobCheck("timers", "job:bnb-timers", "Booking timers and notifications (every minute)", 3 * MIN, true));
  checks.push(jobCheck("reconcile", "job:payments-reconcile", "M-PESA reconcile (every 2 minutes)", 6 * MIN, false));

  if (dbOk) {
    if (!ledgerInvariant) {
      const r = await checkLedgerInvariants().catch(() => null);
      if (r) recordLedgerInvariant(r.ok, r.issues.length);
    }
    const li = ledgerInvariant;
    checks.push(
      !li
        ? { key: "ledger", label: "Ledger check", status: "warn", message: "Could not be checked.", value: null }
        : li.ok
          ? { key: "ledger", label: "Ledger check", status: "ok", message: "Guest funds held match what is owed (last checked " + li.at.toISOString().slice(0, 16).replace("T", " ") + " UTC).", value: 0 }
          : { key: "ledger", label: "Ledger check", status: "fail", message: `${li.issues} problem${li.issues === 1 ? "" : "s"} found. Open Finance → Ledger.`, value: li.issues }
    );
    const stuck = await prisma.notificationOutbox.count({ where: { status: OutboxStatus.PENDING, createdAt: { lt: new Date(Date.now() - 10 * MIN) } } });
    const failed = await prisma.notificationOutbox.count({ where: { status: OutboxStatus.FAILED } });
    checks.push({
      key: "outbox",
      label: "Notifications and emails",
      status: stuck > 0 ? "warn" : "ok",
      message: stuck > 0 ? `${stuck} waiting more than 10 minutes${failed ? `; ${failed} gave up after 5 tries` : ""}.` : failed ? `Sending normally; ${failed} gave up after 5 tries in the past.` : "Sending normally.",
      value: stuck,
    });
  }
  const status: CheckStatus = checks.some((c) => c.status === "fail") ? "fail" : checks.some((c) => c.status === "warn") ? "warn" : "ok";
  return { ready: status !== "fail", status, checks };
}

/** Prometheus text: the in-process series plus gauges read from the database now. */
export async function metricsText(): Promise<string> {
  const [outboxPending, outboxFailed, withdrawalsWaiting] = await Promise.all([
    prisma.notificationOutbox.count({ where: { status: OutboxStatus.PENDING } }),
    prisma.notificationOutbox.count({ where: { status: OutboxStatus.FAILED } }),
    prisma.withdrawal.count({ where: { status: { in: [WithdrawalStatus.REQUESTED, WithdrawalStatus.APPROVED, WithdrawalStatus.PROCESSING] } } }),
  ]);
  const gauges = [
    { name: "cribspot_outbox_messages", help: "Notification outbox rows by status.", value: outboxPending, labels: { status: "pending" } },
    { name: "cribspot_outbox_messages", help: "Notification outbox rows by status.", value: outboxFailed, labels: { status: "failed" } },
    { name: "cribspot_withdrawals_waiting", help: "Withdrawals requested and not yet paid, rejected or cancelled.", value: withdrawalsWaiting },
    { name: "cribspot_ledger_invariant_ok", help: "1 when the last ledger invariant check in this process passed, 0 when it failed, -1 when not run.", value: ledgerInvariant ? (ledgerInvariant.ok ? 1 : 0) : -1 },
    { name: "cribspot_process_uptime_seconds", help: "API process uptime.", value: Math.round(process.uptime()) },
    ...[...jobs.entries()].map(([job, s]) => ({ name: "cribspot_job_last_start_age_seconds", help: "Seconds since each scheduled job last started.", value: Math.round((Date.now() - s.lastStart.getTime()) / 1000), labels: { job } })),
  ];
  return renderMetrics(gauges);
}
