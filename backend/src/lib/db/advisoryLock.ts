// backend/src/lib/db/advisoryLock.ts — single-runner guard for scheduled jobs (T-014, SC-17).
// Uses a PostgreSQL session-level advisory lock on one dedicated pool connection, so the
// guard holds across processes and API instances: if another runner holds the lock, the
// body is skipped (not queued). Errors from the body are rethrown after the lock is released.
import { pgPool } from "../../utils/prisma";
import { logger } from "../logger";
import { runAsJob } from "../observability/context";
import { jobDuration, jobRuns, jobs, type JobState } from "../observability/metrics";

export type LockOutcome<T> = { ran: true; result: T } | { ran: false };

export async function withAdvisoryLock<T>(name: string, fn: () => Promise<T>): Promise<LockOutcome<T>> {
  const client = await pgPool.connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [name]
    );
    if (!rows[0]?.locked) {
      logger.debug({ job: name }, "job skipped: another runner holds the lock");
      return { ran: false };
    }
    try {
      return { ran: true, result: await fn() };
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [name]);
    }
  } finally {
    client.release();
  }
}

/**
 * Wraps a job body for cron.schedule(): at most one runner at a time. W7-4 (T-123): each run gets its own request id
 * in the log context, and its start, end, outcome and duration are recorded for readiness and /api/metrics.
 */
export function singleRunner(name: string, fn: () => Promise<unknown>) {
  return () =>
    runAsJob(name, async () => {
      const started = Date.now();
      const prev = jobs.get(name);
      const state: JobState = { lastStart: new Date(started), lastEnd: prev?.lastEnd ?? null, lastOk: prev?.lastOk ?? null, lastError: prev?.lastError ?? null, runs: prev?.runs ?? 0 };
      jobs.set(name, state);
      try {
        const out = await withAdvisoryLock(name, fn);
        jobRuns.inc({ job: name, outcome: out.ran ? "ok" : "skipped" });
        if (out.ran) Object.assign(state, { lastEnd: new Date(), lastOk: true, lastError: null, runs: state.runs + 1 });
        return out;
      } catch (err) {
        jobRuns.inc({ job: name, outcome: "error" });
        Object.assign(state, { lastEnd: new Date(), lastOk: false, lastError: (err as Error)?.name ?? "Error", runs: state.runs + 1 });
        logger.error({ job: name, err: { name: (err as Error)?.name, code: (err as { code?: string })?.code } }, "job failed");
        throw err;
      } finally {
        jobDuration.observe({ job: name }, (Date.now() - started) / 1000);
      }
    });
}
