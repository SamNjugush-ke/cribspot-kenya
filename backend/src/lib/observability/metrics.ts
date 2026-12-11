// backend/src/lib/observability/metrics.ts — W7-4 (T-123): a small in-process metrics registry, exposed as
// Prometheus text at GET /api/metrics (internal token or VIEW_SYSTEM_LOGS). No dependency; counters reset on restart.
//
// Series: HTTP requests and latency (by method, route pattern and status class), M-PESA results by flow and code,
// scheduled job runs and durations, ledger invariant status; DB gauges are added at scrape time (outbox backlog,
// withdrawals waiting).

type Labels = Record<string, string>;
const key = (labels: Labels) => Object.keys(labels).sort().map((k) => `${k}="${String(labels[k]).replace(/["\\\n]/g, "_")}"`).join(",");

class Counter {
  readonly values = new Map<string, number>();
  constructor(readonly name: string, readonly help: string) {}
  inc(labels: Labels = {}, by = 1) {
    const k = key(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + by);
  }
  render() {
    const out = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const [k, v] of this.values) out.push(`${this.name}${k ? `{${k}}` : ""} ${v}`);
    return out.join("\n");
  }
}

const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
class Histogram {
  readonly series = new Map<string, { buckets: number[]; sum: number; count: number }>();
  constructor(readonly name: string, readonly help: string) {}
  observe(labels: Labels, seconds: number) {
    const k = key(labels);
    const s = this.series.get(k) ?? { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
    BUCKETS.forEach((b, i) => {
      if (seconds <= b) s.buckets[i]++;
    });
    s.sum += seconds;
    s.count++;
    this.series.set(k, s);
  }
  render() {
    const out = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const [k, s] of this.series) {
      const pre = k ? `${k},` : "";
      BUCKETS.forEach((b, i) => out.push(`${this.name}_bucket{${pre}le="${b}"} ${s.buckets[i]}`));
      out.push(`${this.name}_bucket{${pre}le="+Inf"} ${s.count}`);
      out.push(`${this.name}_sum${k ? `{${k}}` : ""} ${s.sum.toFixed(6)}`);
      out.push(`${this.name}_count${k ? `{${k}}` : ""} ${s.count}`);
    }
    return out.join("\n");
  }
}

export const httpRequests = new Counter("cribspot_http_requests_total", "HTTP requests by method, route pattern and status class.");
export const httpDuration = new Histogram("cribspot_http_request_duration_seconds", "HTTP request latency in seconds.");
export const mpesaResults = new Counter("cribspot_mpesa_results_total", "M-PESA answers by flow (package, stay), result code and whether final.");
export const jobRuns = new Counter("cribspot_job_runs_total", "Scheduled job runs by job and outcome (ok, error, skipped).");
export const jobDuration = new Histogram("cribspot_job_duration_seconds", "Scheduled job duration in seconds.");

/** Last run of each scheduled job in this process (for readiness and the System health page). */
export type JobState = { lastStart: Date; lastEnd: Date | null; lastOk: boolean | null; lastError: string | null; runs: number };
export const jobs = new Map<string, JobState>();

/** Ledger invariant result of the last check in this process (nightly job or readiness on demand). */
export let ledgerInvariant: { at: Date; ok: boolean; issues: number } | null = null;
export function recordLedgerInvariant(ok: boolean, issues: number) {
  ledgerInvariant = { at: new Date(), ok, issues };
}

export function recordMpesaResult(flow: "package" | "stay", code: number | null, final: boolean) {
  mpesaResults.inc({ flow, code: code === null ? "none" : String(code), final: final ? "yes" : "no" });
}

/** Prometheus text for every registered series plus the gauges given at scrape time. */
export function renderMetrics(gauges: Array<{ name: string; help: string; value: number; labels?: Labels }>): string {
  const parts = [httpRequests.render(), httpDuration.render(), mpesaResults.render(), jobRuns.render(), jobDuration.render()];
  const byName = new Map<string, typeof gauges>();
  for (const g of gauges) byName.set(g.name, [...(byName.get(g.name) ?? []), g]);
  for (const [name, gs] of byName) {
    parts.push([`# HELP ${name} ${gs[0].help}`, `# TYPE ${name} gauge`, ...gs.map((g) => `${name}${g.labels ? `{${key(g.labels)}}` : ""} ${g.value}`)].join("\n"));
  }
  return parts.join("\n") + "\n";
}
