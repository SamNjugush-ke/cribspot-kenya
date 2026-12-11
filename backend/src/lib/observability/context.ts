// backend/src/lib/observability/context.ts — W7-4 (T-123): one request id across HTTP, scheduled jobs and the
// M-PESA callbacks (which are HTTP). The logger adds it to every line written inside the context.
import { AsyncLocalStorage } from "async_hooks";
import { randomUUID } from "crypto";

export type RequestContext = { requestId: string; job?: string };
export const contextStore = new AsyncLocalStorage<RequestContext>();

export function currentRequestId(): string | undefined {
  return contextStore.getStore()?.requestId;
}

/** Runs `fn` with a fresh id for a scheduled job run ("job:<name>:<uuid>"). */
export function runAsJob<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return contextStore.run({ requestId: `job:${name}:${randomUUID()}`, job: name }, fn);
}
