import { describe, expect, it } from "vitest";
import cron from "node-cron";

// node-cron 4.x keeps a registry of scheduled tasks: getTasks() returns a Map
// (verified against node-cron 4.2.1 in W1-2).
describe("schedulers", () => {
  it("importing createApp and the scheduler module registers no cron task", async () => {
    await import("../src/app");
    await import("../src/jobs/scheduler");
    expect(cron.getTasks().size).toBe(0);
  });

  it("startSchedulers() registers the nine jobs (BnB timers since W3-8; earnings release and ledger check since W6)", async () => {
    const { startSchedulers } = await import("../src/jobs/scheduler");
    startSchedulers();
    try {
      expect(cron.getTasks().size).toBe(10);
    } finally {
      for (const task of cron.getTasks().values()) task.destroy();
    }
    expect(cron.getTasks().size).toBe(0);
  });
});
