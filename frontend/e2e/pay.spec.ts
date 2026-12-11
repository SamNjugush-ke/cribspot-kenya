import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W6 (A-55): pay now through CribSpot, end to end on the test API. M-PESA is a fake Daraja started by the e2e
// harness (backend/test/e2e/fakeDaraja.ts): no network, no money; it answers the STK push and posts the callback.
// Journeys: accept → pay → confirmed → address; cancel → refund queue → mark refunded → guest confirms → Refunded;
// release (delay set to 0, check-in today) → withdrawal → mark paid → balances; settings changes shown in the text.
const API = "http://localhost:4100";
const SUPER = { email: "e2e-super@e2e.cribspot.test", password: "e2e-Super-only-in-test-db" };
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const STAY = { id: "e2estaygardenfixture00001", title: "E2E Garden Stay" };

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
const key = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const auth = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

async function requestStay(request: APIRequestContext, guest: Session, a: number, b: number) {
  const r = await request.post(`${API}/api/reservations`, { headers: { ...auth(guest), "Idempotency-Key": key("pay-e2e") }, data: { listingId: STAY.id, checkIn: day(a), checkOut: day(b), guests: 1 } });
  expect(r.status(), await r.text()).toBe(201);
  return r.json() as Promise<{ id: string; code: string }>;
}
async function setPaymentRules(request: APIRequestContext, sup: Session, payments: Record<string, unknown>) {
  const cur = await (await request.get(`${API}/api/admin/platform-rules`, { headers: auth(sup) })).json();
  const r = await request.put(`${API}/api/admin/platform-rules`, { headers: auth(sup), data: { rules: { ...cur.rules, payments: { ...cur.rules.payments, ...payments } }, reason: "Pay-now e2e check" } });
  expect(r.status()).toBe(200);
}

test.describe.serial("Pay now through CribSpot", () => {
  test.setTimeout(300_000);

  test.afterAll(async ({ request }) => {
    const sup = await login(request, SUPER);
    const { defaults } = await (await request.get(`${API}/api/admin/platform-rules`, { headers: auth(sup) })).json();
    await request.put(`${API}/api/admin/platform-rules`, { headers: auth(sup), data: { rules: defaults, reason: "Restore the defaults after the e2e run" } });
    await request.put(`${API}/api/admin/fee-schedule`, { headers: auth(sup), data: { schedule: { type: "PERCENT", percentBp: 400 }, reason: "Restore the default fee after the e2e run" } });
  });

  test("accept with pay now → the guest pays with M-PESA → the booking confirms itself → the address is shown", async ({ browser, request }) => {
    const guestS = await login(request, RENTER);
    const res = await requestStay(request, guestS, 150, 152);
    const host = await as(browser, await login(request, LISTER));
    await host.goto(`/dashboard/lister/reservations/${res.id}`);
    // W7g (HostReservation board): the answer panel is on the page; pay now is the default choice.
    await expect(host.getByRole("heading", { name: "Answer this request" })).toBeVisible({ timeout: 90_000 });
    const split = host.getByTestId("pay-now-split");
    await expect(split).toContainText("CribSpot fee", { timeout: 30_000 });
    await expect(split).toContainText("(4%)");
    await expect(split).toContainText("You receive");
    await host.getByRole("button", { name: "Accept request" }).click();
    await expect(host.getByText("Awaiting payment").first()).toBeVisible({ timeout: 30_000 });

    const guest = await as(browser, guestS);
    await guest.goto(`/dashboard/trips/${res.id}`);
    const panel = guest.getByTestId("pay-with-mpesa");
    await expect(panel).toBeVisible({ timeout: 90_000 });
    await expect(guest.getByRole("heading", { name: "Address and check-in" })).toHaveCount(0);
    await guest.getByLabel("M-PESA number").fill("0712345678");
    await panel.getByRole("button", { name: /^Pay KES .* with M-PESA$/ }).click();
    // The fake M-PESA sends the result; the page updates by itself.
    const paid = guest.getByTestId("paid-to-cribspot");
    await expect(paid).toBeVisible({ timeout: 60_000 });
    await expect(paid).toContainText("M-PESA receipt");
    await expect(guest.getByText("Confirmed").first()).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Address and check-in" })).toBeVisible();

    await host.reload();
    await expect(host.getByText("Paid through CribSpot")).toBeVisible({ timeout: 60_000 });
  });

  test("cancel → refund queue → mark refunded (review step) → the guest confirms → Refunded", async ({ browser, request }) => {
    const guestS = await login(request, RENTER);
    const mine = (await (await request.get(`${API}/api/reservations/mine`, { headers: auth(guestS) })).json()) as { id: string; code: string; status: string; listing: { id: string }; payNow: { paid: boolean } | null }[];
    const r = mine.find((x) => x.listing.id === STAY.id && x.status === "CONFIRMED" && x.payNow?.paid)!;
    expect(r).toBeTruthy();
    const c = await request.post(`${API}/api/reservations/${r.id}/cancel`, { headers: auth(guestS), data: { reasonCode: "CHANGE_OF_PLANS" } });
    expect((await c.json()).status).toBe("CANCELLATION_REFUND_PENDING");
    const due = (await c.json()).cancellation.refundEntitledKes as number;

    const admin = await as(browser, await login(request, SUPER));
    await admin.goto("/dashboard/super/finance/refunds");
    const item = admin.getByTestId("refund-item").filter({ hasText: r.code });
    await item.getByRole("button", { name: "Mark refunded" }).click({ timeout: 90_000 });
    const dlg = admin.getByRole("dialog");
    await expect(dlg).toContainText(r.code);
    await dlg.getByLabel("Reference of the transfer").fill(`RFE2E${Date.now().toString(36).toUpperCase()}`.slice(0, 20));
    await dlg.getByLabel("Amount sent (KES)").fill(String(due - 1));
    await dlg.getByRole("checkbox").check();
    await expect(dlg.getByRole("button", { name: "Record the refund" })).toBeDisabled(); // amount must match
    await dlg.getByLabel("Amount sent (KES)").fill(String(due));
    await dlg.getByRole("button", { name: "Record the refund" }).click();
    await expect(dlg).toHaveCount(0, { timeout: 30_000 });

    const guest = await as(browser, guestS);
    await guest.goto(`/dashboard/trips/${r.id}`);
    await expect(guest.getByRole("heading", { name: "Did you receive the refund?" })).toBeVisible({ timeout: 90_000 });
    await guest.getByRole("button", { name: "Yes, I received it" }).first().click();
    await expect(guest.getByText("Refunded").first()).toBeVisible({ timeout: 30_000 });
  });

  test("release (delay 0, check-in today) → the host withdraws → an admin marks it paid after the review → balances", async ({ browser, request }) => {
    const sup = await login(request, SUPER);
    await setPaymentRules(request, sup, { releaseDelayDays: 0 });
    const guestS = await login(request, RENTER);
    const hostS = await login(request, LISTER);
    const res = await requestStay(request, guestS, 0, 1);
    expect((await request.post(`${API}/api/host/reservations/${res.id}/accept`, { headers: auth(hostS), data: { paymentMode: "PAY_NOW" } })).ok()).toBeTruthy();
    expect((await request.post(`${API}/api/reservations/${res.id}/pay`, { headers: { ...auth(guestS), "Idempotency-Key": key("stk") }, data: { phone: "0712345678" } })).status()).toBe(201);
    await expect.poll(async () => (await (await request.get(`${API}/api/reservations/${res.id}`, { headers: auth(guestS) })).json()).status, { timeout: 60_000 }).toBe("CONFIRMED");
    // The release job (every few seconds in the e2e harness) makes it available.
    await expect.poll(async () => (await (await request.get(`${API}/api/host/reservations/${res.id}`, { headers: auth(hostS) })).json()).payNow.releasedAt, { timeout: 60_000 }).toBeTruthy();

    const host = await as(browser, hostS);
    await host.goto("/dashboard/lister/earnings");
    const tiles = host.getByTestId("earnings-tiles");
    await expect(tiles).toBeVisible({ timeout: 90_000 });
    const before = await (await request.get(`${API}/api/wallet`, { headers: auth(hostS) })).json();
    expect(before.tiles.availableKes).toBeGreaterThan(0);
    // W7g (HostEarnings board): the withdrawal form is on the page.
    await host.getByLabel("Your password").fill(LISTER.password);
    await host.getByRole("button", { name: /^Request withdrawal of KES/ }).click();
    await expect(host.getByText("Waiting to be paid").first()).toBeVisible({ timeout: 30_000 });
    const mid = await (await request.get(`${API}/api/wallet`, { headers: auth(hostS) })).json();
    expect(mid.tiles).toMatchObject({ availableKes: 0, inWithdrawalKes: before.tiles.availableKes });

    const admin = await as(browser, sup);
    await admin.goto("/dashboard/super/finance/withdrawals");
    const row = admin.getByTestId("withdrawal-row").first();
    // W7h (AdminWithdrawals board): "Review" opens the review side panel; the checks before posting are unchanged.
    await row.getByRole("button", { name: /^Review the withdrawal/ }).click({ timeout: 90_000 });
    const dlg = admin.getByRole("complementary", { name: "Check before recording the payment" });
    await expect(dlg.getByTestId("withdrawal-review")).toContainText("M-PESA +254 700 000 111", { timeout: 30_000 });
    await dlg.getByLabel("Reference of the transfer").fill(`WDE2E${Date.now().toString(36).toUpperCase()}`.slice(0, 20));
    await dlg.getByLabel("Amount sent (KES)").fill(String(before.tiles.availableKes));
    await dlg.getByRole("checkbox").check();
    await dlg.getByRole("button", { name: "Record as paid" }).click();
    await expect(dlg).toHaveCount(0, { timeout: 30_000 });

    const after = await (await request.get(`${API}/api/wallet`, { headers: auth(hostS) })).json();
    expect(after.tiles).toMatchObject({ availableKes: 0, inWithdrawalKes: 0, paidOutKes: before.tiles.paidOutKes + before.tiles.availableKes });
    await host.reload();
    await expect(host.getByText("Paid", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
    // The ledger still balances.
    expect((await (await request.get(`${API}/api/admin/finance/summary`, { headers: auth(sup) })).json()).balanced).toBe(true);
  });

  test("changing the release delay and the fee changes the text hosts see", async ({ browser, request }) => {
    const admin = await as(browser, await login(request, SUPER));
    await admin.goto("/dashboard/super/rules");
    await expect(admin.getByRole("heading", { name: "Rules and limits" })).toBeVisible({ timeout: 90_000 });
    await admin.getByLabel("Earnings available after check-in").fill("3");
    await admin.getByLabel("Reason for the change (kept in the audit log)").fill("Shorter release for the e2e check");
    await admin.getByRole("button", { name: /^Save \d+ changes?$/ }).click();
    await expect(admin.getByText(/Saved \d+ change/)).toBeVisible({ timeout: 30_000 });

    await admin.goto("/dashboard/super/finance/fees");
    await expect(admin.getByTestId("fee-current")).toBeVisible({ timeout: 90_000 });
    await admin.getByLabel("Percentage of the booking total").fill("5");
    await admin.getByLabel("Booking total", { exact: true }).fill("20000");
    await expect(admin.getByTestId("fee-calc")).toContainText("CribSpot fee KES 1,000 · host receives KES 19,000");
    await admin.getByLabel("Reason for the change (kept in the audit log)").fill("Fee change for the e2e check");
    await admin.getByRole("button", { name: "Save as a new version" }).click();
    await expect(admin.getByTestId("fee-current")).toHaveText("5%", { timeout: 30_000 });

    const visitor = await (await browser.newContext({ storageState: ESSENTIAL })).newPage();
    await visitor.goto("/list-property");
    await expect(visitor.getByText(/CribSpot's fee \(5%\) 3 days after check-in/)).toBeVisible({ timeout: 90_000 });
  });
});
