import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W5 CF-5: the messaging reachability matrix, two browser contexts per pair. For each allowed pair: A sends,
// B (with the conversation OPEN) sees it live without a reload; B replies, A sees it live; both reload and the
// thread persists in order. Also: the unread badge updates live on another page; a message sent while the
// other side is away arrives with the unread count on the next load; announcements arrive live; a pair outside
// a listing, booking or support context is refused; the composer stays visible; older messages load on scroll.
// Fixtures: backend/test/e2e/fixtures.ts (fake accounts, _test database only).
const API = "http://localhost:4100";
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const ADMIN = { email: "e2e-admin@e2e.cribspot.test", password: "e2e-Admin-only-in-test-db" };
const LISTING = "e2e-published-listing";
const STAY = "e2estaygardenfixture00001";

type Session = { token: string; user: { id: string } };
async function login(request: APIRequestContext, who: { email: string; password: string }): Promise<Session> {
  const r = await request.post(`${API}/api/auth/login`, { data: who });
  expect(r.ok()).toBeTruthy();
  return r.json();
}
async function as(browser: Browser, s: Session, width = 1280, height = 800): Promise<Page> {
  const ctx = await browser.newContext({ storageState: ESSENTIAL, viewport: { width, height } });
  await ctx.addInitScript((x) => {
    localStorage.setItem("rk_token", x.token);
    localStorage.setItem("rk_user", JSON.stringify(x.user));
  }, s);
  return ctx.newPage();
}
const api = (request: APIRequestContext, s: Session) => ({
  post: (p: string, data: object, headers: Record<string, string> = {}) => request.post(`${API}${p}`, { data, headers: { Authorization: `Bearer ${s.token}`, ...headers } }),
  get: (p: string) => request.get(`${API}${p}`, { headers: { Authorization: `Bearer ${s.token}` } }),
});
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(Date.now() + n * 86_400_000));

async function openThread(page: Page, query: string) {
  await page.goto(`/dashboard/messages?${query}`);
  await expect(page.getByTestId("message-list")).toBeVisible({ timeout: 90_000 });
}
async function say(page: Page, text: string) {
  await page.getByLabel(/^Message to /).fill(text);
  await page.keyboard.press("Enter");
}

/** The sidebar's unread count (no badge = 0); never waits for the badge to appear. */
async function badge(page: Page) {
  const b = page.getByTestId("unread-badge");
  // W7i: the badge reads "3 unread" (the word is for screen readers since W7e); take the leading number.
  return (await b.count()) ? parseInt((await b.first().textContent()) || "0", 10) || 0 : 0;
}

/** The live exchange for one pair; both pages already show the conversation. */
async function exchange(a: Page, b: Page, tag: string) {
  const one = `Hello from A (${tag} ${Date.now()})`;
  const two = `Reply from B (${tag} ${Date.now()})`;
  await say(a, one);
  await expect(b.getByTestId("message-list").getByText(one)).toBeVisible({ timeout: 30_000 }); // live, no reload
  await say(b, two);
  await expect(a.getByTestId("message-list").getByText(two)).toBeVisible({ timeout: 30_000 });
  for (const p of [a, b]) {
    await p.reload();
    const list = p.getByTestId("message-list");
    await expect(list.getByText(two)).toBeVisible({ timeout: 60_000 });
    const text = await list.innerText();
    expect(text.indexOf(one)).toBeLessThan(text.indexOf(two)); // persisted, in order
  }
}

test.describe.serial("messaging matrix", () => {
  test.setTimeout(Number(process.env.MSG_TIMEOUT || 600_000));

  test("guest ↔ host on a booking conversation", async ({ browser, request }) => {
    const guest = await login(request, RENTER);
    const host = await login(request, LISTER);
    const r = await api(request, guest).post("/api/reservations", { listingId: STAY, checkIn: day(80), checkOut: day(82), guests: 1, message: "Is there parking?" }, { "Idempotency-Key": `msg-e2e-${Date.now()}-abcdef` });
    expect(r.status()).toBe(201);
    const res = await r.json();
    const g = await as(browser, guest);
    const h = await as(browser, host);
    await openThread(g, `reservation=${res.id}`);
    await openThread(h, `reservation=${res.id}`);
    await expect(h.getByRole("link", { name: `Booking ${res.code}` })).toBeVisible();
    await exchange(g, h, "booking");
  });

  test("customer ↔ lister on a rental enquiry; the unread badge updates live on another page", async ({ browser, request }) => {
    const customer = await login(request, RENTER);
    const lister = await login(request, LISTER);
    const e = await api(request, customer).post("/api/messages/threads", { propertyId: LISTING, content: "Is the flat still available?" });
    expect(e.status()).toBe(201);
    const { conversationId } = await e.json();
    const c = await as(browser, customer);
    const l = await as(browser, lister);
    await openThread(c, `thread=${conversationId}`);
    await openThread(l, `thread=${conversationId}`);
    await expect(l.getByRole("link", { name: "E2E Published Test Listing" })).toBeVisible();
    await exchange(c, l, "enquiry");

    // The lister moves to the overview; a new message raises the badge there without a reload.
    await l.goto("/dashboard/lister");
    await expect(l.getByRole("heading").first()).toBeVisible({ timeout: 60_000 });
    const before = await badge(l);
    await say(c, `Are viewings possible this week? (${Date.now()})`);
    await expect.poll(async () => await badge(l), { timeout: 30_000 }).toBeGreaterThan(before);
  });

  test("a message sent while the other side is away arrives with the unread count on the next load", async ({ browser, request }) => {
    const customer = await login(request, RENTER);
    const lister = await login(request, LISTER);
    const text = `Sent while you were away (${Date.now()})`;
    const e = await api(request, customer).post("/api/messages/threads", { propertyId: LISTING, content: text });
    const { conversationId } = await e.json();
    const l = await as(browser, lister);
    await l.goto("/dashboard/messages");
    const item = l.getByRole("button").filter({ hasText: text });
    await expect(item).toBeVisible({ timeout: 90_000 });
    await expect(item.getByLabel(/unread/)).toBeVisible();
    await item.click();
    await expect(l.getByTestId("message-list").getByText(text)).toBeVisible({ timeout: 30_000 });
    expect(conversationId).toBeTruthy();
  });

  test("lister ↔ CribSpot support: a reply appears live in the open ticket", async ({ browser, request }) => {
    const lister = await login(request, LISTER);
    const admin = await login(request, ADMIN);
    const subject = `Package question ${Date.now()}`;
    const t = await request.post(`${API}/api/support/tickets`, { headers: { Authorization: `Bearer ${lister.token}` }, multipart: { subject, message: "My featured slot is missing." } });
    expect(t.status()).toBe(201);
    const ticket = await t.json();
    const l = await as(browser, lister);
    await l.goto("/dashboard/messages/support");
    await l.getByText(subject).first().click({ timeout: 90_000 });
    await expect(l.getByText("My featured slot is missing.").first()).toBeVisible({ timeout: 30_000 });
    const reply = `We have restored it (${Date.now()})`;
    const r = await request.post(`${API}/api/support/tickets/${ticket.id}/messages`, { headers: { Authorization: `Bearer ${admin.token}` }, multipart: { content: reply } });
    expect(r.status()).toBe(201);
    await expect(l.getByText(reply)).toBeVisible({ timeout: 30_000 }); // live, no reload
  });

  test("an announcement reaches the customer live; a customer cannot message an arbitrary user", async ({ browser, request }) => {
    const customer = await login(request, RENTER);
    const admin = await login(request, ADMIN);
    const c = await as(browser, customer);
    await c.goto("/dashboard/customer");
    await expect(c.getByRole("heading").first()).toBeVisible({ timeout: 60_000 });
    const before = await badge(c);
    const b = await api(request, admin).post("/api/messages/broadcast", { subject: "Maintenance", content: `Tonight at 10 pm (${Date.now()})`, audienceRole: "RENTER" });
    expect(b.status()).toBeLessThan(300);
    await expect.poll(async () => await badge(c), { timeout: 30_000 }).toBeGreaterThan(before);

    // Staff can always be reached; a listing conversation is reopened; an arbitrary user is refused (403).
    expect((await api(request, customer).post("/api/messages/start-direct", { email: ADMIN.email })).status()).toBe(201);
    expect((await api(request, await login(request, LISTER)).post("/api/messages/start-direct", { email: RENTER.email })).status()).toBe(201);
    const strangerEmail = `stranger-${Date.now()}@e2e.cribspot.test`;
    const s = await request.post(`${API}/api/auth/signup`, { data: { name: "Stranger", email: strangerEmail, password: "stranger-pass-123", phone: `07${String(Date.now()).slice(-8)}` } });
    expect(s.status()).toBe(201);
    const refused = await api(request, customer).post("/api/messages/start-direct", { email: strangerEmail });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).code).toBe("MESSAGING_NOT_ALLOWED");
  });

  test("layout: the composer is visible without scrolling; older messages load when scrolling up; phones show list then thread", async ({ browser, request }) => {
    const customer = await login(request, RENTER);
    const lister = await login(request, LISTER);
    const e = await api(request, customer).post("/api/messages/threads", { propertyId: LISTING, content: "history 0" });
    const { conversationId } = await e.json();
    for (let i = 1; i <= 60; i++) await api(request, customer).post(`/api/messages/threads/${conversationId}/messages`, { content: `history ${i}` });

    for (const [w, h] of [[1280, 720], [390, 844]] as const) {
      const l = await as(browser, lister, w, h);
      await openThread(l, `thread=${conversationId}`);
      const list = l.getByTestId("message-list");
      await expect(list.getByText("history 60", { exact: true })).toBeInViewport({ timeout: 30_000 }); // opened at the newest
      const composer = l.getByLabel(/^Message to /);
      await expect(composer).toBeInViewport();
      await expect(l.getByRole("button", { name: "Send" })).toBeInViewport();
      const fit = await l.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: window.innerHeight }));
      expect(fit.sh, `page height at ${w}×${h}`).toBeLessThanOrEqual(fit.ih + 1);
      // Older messages load on scroll-up (only the newest 50 come first).
      await expect(list.getByText("history 0", { exact: true })).toHaveCount(0);
      for (let i = 0; i < 6 && !(await list.getByText("history 0", { exact: true }).count()); i++) {
        await list.evaluate((el) => el.scrollTo({ top: 0 }));
        await l.waitForTimeout(600);
      }
      await expect(list.getByText("history 0", { exact: true })).toHaveCount(1);
      if (w < 768) {
        await l.getByRole("button", { name: "Back to conversations" }).click();
        await expect(l.getByText("Inbox")).toBeVisible();
      }
      await l.context().close();
    }
  });
});
