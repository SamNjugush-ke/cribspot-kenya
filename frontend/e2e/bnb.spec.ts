import { expect, test, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W4-B7 BnB journeys on the redesigned screens, against the test API (fixtures in backend/test/e2e/fixtures.ts:
// fake accounts and a published stay that exist only in the _test database). No real payment happens. Pay on
// arrival / at check-out: the guest pays the host directly. Pay now (W6, collected by CribSpot): pay.spec.ts.
const API = "http://localhost:4100";
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const ADMIN = { email: "e2e-admin@e2e.cribspot.test", password: "e2e-Admin-only-in-test-db" };
const STAY = { id: "e2estaygardenfixture00001", slug: "e2e-garden-stay", title: "E2E Garden Stay" };

function day(offset: number) {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(d); // YYYY-MM-DD
}

async function as(browser: Browser, who: { email: string; password: string }): Promise<Page> {
  const ctx = await browser.newContext({ storageState: ESSENTIAL });
  const res = await ctx.request.post(`${API}/api/auth/login`, { data: who });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  await ctx.addInitScript((s) => {
    localStorage.setItem("rk_token", s.token);
    localStorage.setItem("rk_user", JSON.stringify(s.user));
  }, body);
  return ctx.newPage();
}

test.describe.serial("BnB Stays journeys", () => {
  test.setTimeout(240_000);
  let guest: Page;
  let host: Page;

  test("a customer requests a stay; the host accepts with pay on arrival; the guest sees the host's payment details and the private details", async ({ browser }) => {
    guest = await as(browser, RENTER);
    host = await as(browser, LISTER);
    const checkIn = day(40);
    const checkOut = day(42);

    // Customer: stay page with dates → server quote → request.
    await guest.goto(`/stays/${STAY.slug}?checkIn=${checkIn}&checkOut=${checkOut}&guests=1`);
    await expect(guest.getByRole("heading", { name: STAY.title })).toBeVisible({ timeout: 60_000 });
    await expect(guest.getByLabel("Price breakdown")).toContainText("KES 10,000", { timeout: 30_000 });
    await guest.getByRole("button", { name: "Request to book" }).click();
    await expect(guest.getByRole("heading", { name: "Request sent" })).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByText("Do not pay anything yet.", { exact: false })).toBeVisible();

    // Host: the request is in the queue → accept with "Pay on arrival" (W6: pay now is collected by CribSpot; pay.spec).
    await host.goto("/dashboard/lister/reservations");
    await host.goto((await host.getByRole("link", { name: STAY.title }).first().getAttribute("href", { timeout: 60_000 }))!);
    await expect(host.getByText("Answer by", { exact: false }).first()).toBeVisible({ timeout: 60_000 });
    // W7g (HostReservation board): the answer panel is on the page, not in a dialog.
    await host.getByRole("radio", { name: /Pay on arrival/ }).check();
    await host.getByRole("button", { name: "Accept request" }).click();
    await expect(host.getByText("Confirmed").first()).toBeVisible({ timeout: 30_000 });

    // Customer: confirmed — the host's till (pay on arrival) and the private address and check-in details are shown.
    await guest.goto("/dashboard/trips");
    await guest.goto((await guest.getByRole("link", { name: STAY.title }).first().getAttribute("href", { timeout: 60_000 }))!);
    await expect(guest.getByRole("heading", { name: "How to pay the host" })).toBeVisible({ timeout: 60_000 });
    await expect(guest.getByText("5123456")).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Address and check-in" })).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByText("E2E House 7", { exact: false })).toBeVisible();
    // U-7: the exact pin is drawn, with an "open in maps" link.
    await expect(guest.locator(".leaflet-container")).toHaveCount(1, { timeout: 30_000 });
    // CF-4: Google Maps and directions from the exact pin.
    await expect(guest.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=-1\.3195/);
    await expect(guest.getByRole("link", { name: "Directions" })).toHaveAttribute("href", /google\.com\/maps\/dir\/\?api=1&destination=-1\.3195/);
    // U-11: "Message the host" opens this booking's conversation.
    await expect(guest.getByRole("link", { name: "Message the host" })).toHaveAttribute("href", /\/dashboard\/messages\?reservation=/);
  });

  test("an admin decides a dispute the guest opened", async ({ browser }) => {
    await guest.getByRole("button", { name: "Report a problem to CribSpot" }).click();
    await guest.getByRole("dialog").getByLabel("What happened?").fill("The hot water did not work during the stay.");
    await guest.getByRole("dialog").getByRole("button", { name: "Open dispute" }).click();
    await expect(guest.getByText("In dispute").first()).toBeVisible({ timeout: 30_000 });

    const admin = await as(browser, ADMIN);
    await admin.goto("/dashboard/super/bnb/disputes");
    await expect(admin.getByText("The hot water did not work during the stay.")).toBeVisible({ timeout: 60_000 });
    await admin.getByRole("button", { name: "Decide" }).first().click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByLabel("Note to both parties").fill("The host fixed the water heater; the booking stands.");
    await dialog.getByRole("button", { name: "Decide" }).click();
    await expect(admin.getByText("No open disputes.")).toBeVisible({ timeout: 30_000 });

    await guest.reload();
    await expect(guest.getByText("Confirmed").first()).toBeVisible({ timeout: 30_000 });
  });

  test("a host blocks dates on the stay calendar", async () => {
    await host.goto(`/dashboard/lister/stays/${STAY.id}`);
    await host.getByRole("tab", { name: "Calendar" }).click(); // W7g: the calendar is the editor's Calendar tab
    await expect(host.getByRole("heading", { name: "Calendar" })).toBeVisible({ timeout: 60_000 });
    // U-13: an end before the start is explained, and nothing is sent.
    await host.getByLabel("First night").fill(day(70));
    await host.getByLabel("Available again from").fill(day(68));
    await host.getByRole("button", { name: "Block", exact: true }).click();
    await expect(host.getByText("‘Available again from’ must be after the first night.")).toBeVisible();
    await host.getByLabel("First night").fill(day(60));
    await host.getByLabel("Available again from").fill(day(63));
    await host.getByLabel("Note (only you see it)").fill("Family visit");
    await host.getByRole("button", { name: "Block", exact: true }).click();
    await expect(host.getByText("Family visit")).toBeVisible({ timeout: 30_000 });
    await expect(host.getByText(/Booking CS-/)).toBeVisible();
  });

  test("CF-1: the host cancels the paid booking with a refund; the guest confirms it on the overview; the booking shows Refunded", async () => {
    // The confirmed booking from the first journey (its trip page is still open in `guest`).
    const tripUrl = guest.url();
    await host.goto("/dashboard/lister/reservations");
    await host.goto((await host.getByRole("link", { name: STAY.title }).first().getAttribute("href", { timeout: 60_000 }))!);
    await host.getByRole("button", { name: "Cancel booking" }).first().click();
    const dlg = host.getByRole("dialog");
    await dlg.getByRole("radio", { name: "Yes" }).first().check(); // paid (on arrival, in this journey)
    await dlg.locator('input[name="hrev"]').first().check(); // expecting money back: Yes
    await dlg.getByLabel(/Reference of the refund you sent/).fill("REVE2E0001");
    await dlg.getByLabel("Reason").selectOption("EMERGENCY");
    await dlg.getByRole("button", { name: "Cancel booking" }).click();
    await expect(host.getByText("Refund pending").first()).toBeVisible({ timeout: 30_000 });

    // Guest: the trip page asks at the top, with the reference.
    await guest.goto(tripUrl);
    await expect(guest.getByRole("heading", { name: "Did you receive the refund?" })).toBeVisible({ timeout: 60_000 });
    await expect(guest.getByText("REVE2E0001").first()).toBeVisible();
    await expect(guest.getByRole("button", { name: "No, it has not arrived" })).toBeVisible();

    // Guest overview: the same question; "Yes" ends in Refunded.
    await guest.goto("/dashboard/customer");
    const box = guest.getByRole("region", { name: "Did you receive your refund?" });
    await expect(box).toContainText("REVE2E0001", { timeout: 60_000 });
    await box.getByRole("button", { name: "Yes, I received it" }).click();
    await expect(box).toHaveCount(0, { timeout: 30_000 });
    await guest.goto(tripUrl);
    await expect(guest.getByText("Refunded").first()).toBeVisible({ timeout: 60_000 });
    await expect(guest.getByText(/confirmed by the guest · cancelled by the host/).first()).toBeVisible();
    // No map and no private details once the booking is cancelled (CF-4).
    await expect(guest.getByRole("heading", { name: "Address and check-in" })).toHaveCount(0);

    // Host sees Refunded too.
    await host.reload();
    await expect(host.getByText("Refunded").first()).toBeVisible({ timeout: 30_000 });
  });
});
