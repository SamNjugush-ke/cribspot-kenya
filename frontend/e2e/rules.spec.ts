import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W5b (SC-21): the super admin changes the host answer window to 2 hours and the refund auto-confirm to 0 days on
// "Rules and limits"; the new figures appear on the stay page, the host's reservations page and the trip page.
// The defaults are restored at the end (the e2e database keeps settings between runs).
const API = "http://localhost:4100";
const SUPER = { email: "e2e-super@e2e.cribspot.test", password: "e2e-Super-only-in-test-db" };
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const STAY = { id: "e2estaygardenfixture00001", slug: "e2e-garden-stay" };

type Session = { token: string; user: unknown };
const login = async (request: APIRequestContext, who: { email: string; password: string }): Promise<Session> => (await request.post(`${API}/api/auth/login`, { data: who })).json();
async function as(browser: Browser, s: Session): Promise<Page> {
  const ctx = await browser.newContext({ storageState: ESSENTIAL, viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript((x) => {
    localStorage.setItem("rk_token", x.token);
    localStorage.setItem("rk_user", JSON.stringify(x.user));
  }, s);
  return ctx.newPage();
}
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(Date.now() + n * 86_400_000));

test.describe.serial("Rules and limits", () => {
  test.setTimeout(400_000);

  test.afterAll(async ({ request }) => {
    const s = await login(request, SUPER);
    const { defaults } = await (await request.get(`${API}/api/admin/platform-rules`, { headers: { Authorization: `Bearer ${s.token}` } })).json();
    await request.put(`${API}/api/admin/platform-rules`, { headers: { Authorization: `Bearer ${s.token}` }, data: { rules: defaults, reason: "Restore the defaults after the e2e run" } });
  });

  test("changing the host answer window and the refund delay changes the texts users see", async ({ browser, request }) => {
    const admin = await as(browser, await login(request, SUPER));
    await admin.goto("/dashboard/super/rules");
    await expect(admin.getByRole("heading", { name: "Rules and limits" })).toBeVisible({ timeout: 90_000 });
    await admin.getByLabel("Host answer window").fill("2");
    await admin.getByLabel("Refund recorded as received after").fill("0");
    await expect(admin.getByText("immediately · default 7 days")).toBeVisible();
    await admin.getByLabel("Reason for the change (kept in the audit log)").fill("Faster answers for the e2e check");
    await admin.getByRole("button", { name: /^Save 2 changes$/ }).click();
    await expect(admin.getByText(/Saved 2 changes/)).toBeVisible({ timeout: 30_000 });

    // Stay page (public).
    const visitor = await (await browser.newContext({ storageState: ESSENTIAL })).newPage();
    await visitor.goto(`/stays/${STAY.slug}`);
    await expect(visitor.getByText("The host answers within 2 hours.")).toBeVisible({ timeout: 90_000 });

    // Host reservations page.
    const host = await as(browser, await login(request, LISTER));
    await host.goto("/dashboard/lister/reservations");
    await expect(host.getByText("Answer requests within 2 hours.")).toBeVisible({ timeout: 90_000 });

    // Trip page: a new request gets the 2-hour deadline from the server; the refund rule says "straight away".
    const guest = await login(request, RENTER);
    const r = await request.post(`${API}/api/reservations`, { headers: { Authorization: `Bearer ${guest.token}`, "Idempotency-Key": `rules-e2e-${Date.now()}-abcdef` }, data: { listingId: STAY.id, checkIn: day(120), checkOut: day(122), guests: 1 } });
    expect(r.status()).toBe(201);
    const res = await r.json();
    const g = await as(browser, guest);
    await g.goto(`/dashboard/trips/${res.id}`);
    await expect(g.getByTestId("refund-rule")).toContainText("recorded as received straight away", { timeout: 90_000 });
    const due = new Date(res.deadlines.hostResponseBy).getTime();
    expect(Math.abs(due - (Date.now() + 2 * 3_600_000))).toBeLessThan(5 * 60_000);
    // Withdraw the test request so the fixture calendar stays free.
    await request.post(`${API}/api/reservations/${res.id}/cancel`, { headers: { Authorization: `Bearer ${guest.token}` }, data: { reasonCode: "CHANGE_OF_PLANS" } });
  });
});
