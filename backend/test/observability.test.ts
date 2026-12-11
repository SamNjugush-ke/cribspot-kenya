// W7-4 (T-123): one request id across HTTP and jobs in the logs; redaction of payout details; readiness in plain
// words; metrics behind a token or VIEW_SYSTEM_LOGS. Binding-proven: metrics without the guard → red.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Writable } from "stream";
import express from "express";
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { createLogger } from "../src/lib/logger";
import { requestId } from "../src/lib/http/requestId";
import { contextStore, currentRequestId } from "../src/lib/observability/context";
import { jobs, recordMpesaResult } from "../src/lib/observability/metrics";
import { singleRunner } from "../src/lib/db/advisoryLock";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
function capture() {
  const lines: string[] = [];
  const dest = new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } });
  const log = createLogger(dest as never);
  log.level = "info";
  return { log, lines };
}
const mk = async (email: string, role: "LISTER" | "SUPER_ADMIN") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role } });
  return `Bearer ${generateToken({ id: u.id, role })}`;
};

beforeEach(async () => {
  await truncateAll();
  jobs.clear();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("request id across HTTP and jobs", () => {
  it("every log line inside a request carries its X-Request-Id; a job run carries job:<name>:<uuid>", async () => {
    const { log, lines } = capture();
    const probe = express();
    probe.use(requestId);
    probe.get("/x", async (_req, res) => {
      await new Promise((r) => setTimeout(r, 5)); // across an await
      log.info("inside");
      res.json({ id: currentRequestId() });
    });
    const r = await request(probe).get("/x").set("X-Request-Id", "req-abc-123");
    expect(r.body.id).toBe("req-abc-123");
    expect(JSON.parse(lines[0])).toMatchObject({ requestId: "req-abc-123", msg: "inside" });

    let seen: string | undefined;
    await singleRunner("job:test-probe", async () => {
      seen = currentRequestId();
      log.info("in job");
    })();
    expect(seen).toMatch(/^job:job:test-probe:[0-9a-f-]{36}$/);
    expect(JSON.parse(lines[1])).toMatchObject({ job: "job:test-probe", requestId: seen });
    expect(jobs.get("job:test-probe")).toMatchObject({ lastOk: true, runs: 1 });
    // Outside any context: no id.
    contextStore.exit(() => log.info("outside"));
    expect(JSON.parse(lines[2]).requestId).toBeUndefined();
  });

  it("payout and payment-method details are redacted", () => {
    const { log, lines } = capture();
    log.info({ accountNumber: "0123456789", method: { mpesaPhone: "254712345678", phoneNumber: "254700000001" }, idempotencyKey: "k-123" }, "x");
    for (const secret of ["0123456789", "254712345678", "254700000001", "k-123"]) expect(lines[0]).not.toContain(secret);
  });
});

describe("readiness and System health", () => {
  it("ready when the database answers and the scheduler is starting; 503 when the timers job has not run after start-up", async () => {
    const ok = await request(app).get("/api/health/ready");
    expect(ok.status).toBe(200);
    expect(ok.body.checks.map((c: { key: string }) => c.key)).toEqual(["database", "timers", "reconcile", "ledger", "outbox"]);
    expect(JSON.stringify(ok.body)).not.toMatch(/message/); // statuses only in public
    const up = vi.spyOn(process, "uptime").mockReturnValue(600);
    const stale = await request(app).get("/api/health/ready");
    expect(stale.status).toBe(503);
    expect(stale.body.checks.find((c: { key: string }) => c.key === "timers").status).toBe("fail");
    jobs.set("job:bnb-timers", { lastStart: new Date(), lastEnd: new Date(), lastOk: true, lastError: null, runs: 1 });
    expect((await request(app).get("/api/health/ready")).status).toBe(200);
    up.mockRestore();
  });

  it("503 when the database does not answer", async () => {
    const client = prisma as unknown as { $queryRaw: unknown };
    const original = client.$queryRaw;
    client.$queryRaw = () => Promise.reject(new Error("down"));
    try {
      const r = await request(app).get("/api/health/ready");
      expect(r.status).toBe(503);
      expect(r.body.checks[0]).toEqual({ key: "database", status: "fail" });
    } finally {
      client.$queryRaw = original;
    }
  });

  it("System health: plain words for VIEW_SYSTEM_LOGS only", async () => {
    const lister = await mk("l@obs.cribspot.test", "LISTER");
    const sup = await mk("s@obs.cribspot.test", "SUPER_ADMIN");
    expect((await request(app).get("/api/admin/system-health")).status).toBe(401);
    expect((await request(app).get("/api/admin/system-health").set("Authorization", lister)).status).toBe(403);
    const r = await request(app).get("/api/admin/system-health").set("Authorization", sup);
    expect(r.status).toBe(200);
    expect(r.body.checks.find((c: { key: string }) => c.key === "ledger")).toMatchObject({ status: "ok", label: "Ledger check" });
    expect(r.body.checks.find((c: { key: string }) => c.key === "outbox").message).toBe("Sending normally.");
  });
});

describe("metrics", () => {
  it("Prometheus text for a token or VIEW_SYSTEM_LOGS; refused otherwise", async () => {
    const lister = await mk("l2@obs.cribspot.test", "LISTER");
    const sup = await mk("s2@obs.cribspot.test", "SUPER_ADMIN");
    recordMpesaResult("stay", 1037, false);
    await request(app).get("/api/health");
    expect((await request(app).get("/api/metrics")).status).toBe(401);
    expect((await request(app).get("/api/metrics").set("Authorization", lister)).status).toBe(403);
    expect((await request(app).get("/api/metrics").set("X-Metrics-Token", "wrong-token-wrong-token-wrong-token")).status).toBe(401);
    const r = await request(app).get("/api/metrics").set("Authorization", sup);
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/text\/plain/);
    expect(r.text).toMatch(/cribspot_http_requests_total\{[^}]*route="\/api\/health"[^}]*\} \d+/);
    expect(r.text).toContain('cribspot_mpesa_results_total{code="1037",final="no",flow="stay"} 1');
    expect(r.text).toMatch(/cribspot_withdrawals_waiting 0/);
    expect(r.text).toMatch(/cribspot_outbox_messages\{status="pending"\} 0/);
    const prev = env.METRICS_TOKEN;
    (env as { METRICS_TOKEN?: string }).METRICS_TOKEN = "t".repeat(40);
    expect((await request(app).get("/api/metrics").set("X-Metrics-Token", "t".repeat(40))).status).toBe(200);
    (env as { METRICS_TOKEN?: string }).METRICS_TOKEN = prev;
  });
});
