import { afterAll, describe, expect, it } from "vitest";
import { withAdvisoryLock } from "../src/lib/db/advisoryLock";
import prisma, { pgPool } from "../src/utils/prisma";

afterAll(async () => {
  await prisma.$disconnect();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("withAdvisoryLock (T-014)", () => {
  it("runs the body once when two runners start concurrently", async () => {
    let runs = 0;
    const body = async () => {
      runs += 1;
      await sleep(300);
      return "done";
    };
    const [a, b] = await Promise.all([withAdvisoryLock("test:concurrent", body), withAdvisoryLock("test:concurrent", body)]);
    expect(runs).toBe(1);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
  });

  it("releases the lock afterwards, also when the body throws", async () => {
    await expect(
      withAdvisoryLock("test:release", async () => {
        throw new Error("job failed");
      })
    ).rejects.toThrow("job failed");
    const again = await withAdvisoryLock("test:release", async () => 42);
    expect(again).toEqual({ ran: true, result: 42 });
  });

  it("does not block a different job", async () => {
    let inner: unknown;
    await withAdvisoryLock("test:outer", async () => {
      inner = await withAdvisoryLock("test:other", async () => "ok");
    });
    expect(inner).toEqual({ ran: true, result: "ok" });
  });

  it("returns every pool connection", async () => {
    await withAdvisoryLock("test:pool", async () => null);
    expect(pgPool.waitingCount).toBe(0);
  });
});
