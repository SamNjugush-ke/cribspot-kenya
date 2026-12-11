import { expect, test, type Route } from "@playwright/test";

// W1-16 (H-021): the checkout dialog confirms payments automatically and treats SUCCESS as
// success even without an M-PESA receipt (payments confirmed by the reconcile job have none).
// The payment API is intercepted: no STK push, no Daraja call, no real money.

const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const PLAN = {
  id: "e2e-mock-plan",
  name: "E2E Checkout Package",
  price: 1,
  durationInDays: 30,
  totalListings: 3,
  featuredListings: 1,
  isActive: true,
};
const PAYMENT_ID = "e2e-mock-payment";

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

test("a SUCCESS payment without a transactionCode is shown as paid, after an automatic wait", async ({ page }) => {
  let initiated = false;
  let checksAfterInit = 0;

  await page.route(/\/api\/plans(\?|$)/, (route) => json(route, [PLAN]));
  await page.route(/\/api\/payments\/mpesa\/init$/, (route) => {
    initiated = true;
    return json(route, { message: "STK push initiated", paymentId: PAYMENT_ID, providerRef: "ws_CO_MOCK" }, 201);
  });
  await page.route(/\/api\/payments\/mine(\?|$)/, (route) => {
    if (!initiated) return json(route, []);
    checksAfterInit += 1;
    const status = checksAfterInit === 1 ? "PENDING" : "SUCCESS";
    // No transactionCode: exactly what a reconcile-confirmed payment looks like.
    return json(route, [
      { id: PAYMENT_ID, status, amount: 1, externalRef: "ws_CO_MOCK", transactionCode: null, createdAt: new Date().toISOString() },
    ]);
  });

  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(LISTER.email);
  await main.locator('input[type="password"]').fill(LISTER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard\/lister/, { timeout: 60_000 });

  await page.goto("/dashboard/lister/billing");
  await page.getByRole("button", { name: "Buy this package" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("M-PESA number").fill("0700 000 001");
  await dialog.getByRole("button", { name: "Send prompt" }).click();

  // First automatic check says PENDING: the end-user waiting state is shown.
  await expect(dialog.getByText("Waiting for M-PESA confirmation…")).toBeVisible();
  // The next automatic check (3 s later) says SUCCESS without a receipt: shown as paid.
  await expect(dialog.getByText("Payment received. Your package is active.")).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("PAID", { exact: true })).toBeVisible();
  expect(checksAfterInit).toBeGreaterThanOrEqual(2);
});

// W2a-14 (R-L18): the success state shows the purchased package's expiry, not the soonest-expiring one.
test("after paying, the dialog shows the purchased package's expiry", async ({ page }) => {
  const soonest = "2031-01-15T09:00:00.000Z"; // another package, expiring first
  const purchased = "2033-06-20T09:00:00.000Z";
  let initiated = false;
  await page.route(/\/api\/plans(\?|$)/, (route) => json(route, [PLAN]));
  await page.route(/\/api\/payments\/mpesa\/init$/, (route) => {
    initiated = true;
    return json(route, { message: "STK push initiated", paymentId: PAYMENT_ID, providerRef: "ws_CO_MOCK" }, 201);
  });
  await page.route(/\/api\/payments\/mine(\?|$)/, (route) =>
    json(route, initiated ? [{ id: PAYMENT_ID, status: "SUCCESS", amount: 1, transactionCode: "RCPT1", createdAt: new Date().toISOString() }] : [])
  );
  await page.route(/\/api\/subscriptions\/me(\?|$)/, (route) =>
    json(route, {
      subscriptions: [
        { id: "s-other", planId: "other-plan", plan: { ...PLAN, id: "other-plan", name: "Other" }, isActive: true, startedAt: "2030-01-01T00:00:00.000Z", expiresAt: soonest, remainingListings: 1, remainingFeatured: 0 },
        // The purchased package exists only once the payment has started (so "Buy" is offered first).
        ...(initiated
          ? [{ id: "s-new", planId: PLAN.id, plan: PLAN, isActive: true, startedAt: new Date().toISOString(), expiresAt: purchased, remainingListings: 3, remainingFeatured: 1 }]
          : []),
      ],
      aggregate: { activeCount: initiated ? 2 : 1 },
    })
  );

  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(LISTER.email);
  await main.locator('input[type="password"]').fill(LISTER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard\/lister/, { timeout: 60_000 });
  await page.goto("/dashboard/lister/billing");
  await page.getByRole("button", { name: "Buy this package" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("M-PESA number").fill("0700 000 001");
  await dialog.getByRole("button", { name: "Send prompt" }).click();
  await expect(dialog.getByText("Payment received. Your package is active.")).toBeVisible({ timeout: 15_000 });

  // U-32: dates are shown Kenyan style in Nairobi time, e.g. "20 Jun 2033, 12:00".
  const ke = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
  const [want, notWant] = [ke(purchased), ke(soonest)];
  await expect(dialog.getByText(want)).toBeVisible();
  await expect(dialog.getByText(notWant)).toHaveCount(0);
});

// W2a-14 (R-M24): a relative upload path from the API is loaded from the API origin.
test("a relative /uploads/ image path is resolved against the API origin", async ({ page }) => {
  await page.route(/\/api\/properties\?/, (route) =>
    json(route, {
      items: [{ id: "img-test", title: "Relative image listing", location: "Kilimani", description: "d", status: "PUBLISHED", featured: false, units: [{ id: "u", type: "Apartment", bedrooms: 1, bathrooms: 1, rent: 1000, available: 1 }], images: [{ id: "i", url: "/uploads/properties/x/photo.png", propertyId: "img-test" }], lister: { id: "l", name: "L" } }],
      total: 1, page: 1, limit: 12, pages: 1,
    })
  );
  await page.goto("/browse");
  const img = page.locator('img[src*="/uploads/properties/x/photo.png"]').first();
  await expect(img).toHaveAttribute("src", "http://localhost:4100/uploads/properties/x/photo.png");
});

// T-057 (§16.7): the checkout shows the server's coupon quote and sends the code with the payment.
test("a coupon is quoted by the server, shown as a discount, and sent with the payment", async ({ page }) => {
  let initBody: Record<string, unknown> | null = null;
  await page.route(/\/api\/plans(\?|$)/, (route) => json(route, [{ ...PLAN, price: 1000 }]));
  await page.route(/\/api\/payments\/quote$/, async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (String(body.couponCode).toUpperCase() !== "SAVE25") {
      return json(route, { message: "This coupon code does not exist.", code: "COUPON_NOT_FOUND" }, 400);
    }
    return json(route, { planId: PLAN.id, listPriceKes: 1000, discountKes: 250, payableKes: 750, coupon: { code: "SAVE25", description: null, percentOff: 25, amountOff: null } });
  });
  await page.route(/\/api\/payments\/mpesa\/init$/, (route) => {
    initBody = JSON.parse(route.request().postData() || "{}");
    return json(route, { message: "STK push initiated", paymentId: PAYMENT_ID, providerRef: "ws_CO_MOCK" }, 201);
  });
  await page.route(/\/api\/payments\/mine(\?|$)/, (route) => json(route, []));

  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(LISTER.email);
  await main.locator('input[type="password"]').fill(LISTER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard\/lister/, { timeout: 60_000 });

  await page.goto("/dashboard/lister/billing");
  await page.getByRole("button", { name: "Buy this package" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Have a coupon code?" }).click();
  await dialog.getByLabel("Coupon code").fill("wrong");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog.getByText("This coupon code does not exist.")).toBeVisible();
  await dialog.getByLabel("Coupon code").fill("save25");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog.getByText("KES 250 off")).toBeVisible();
  await expect(dialog.getByText("KES 750", { exact: true })).toBeVisible();

  await dialog.getByLabel("M-PESA number").fill("0700 000 001");
  await dialog.getByRole("button", { name: "Send prompt" }).click();
  await expect(dialog.getByText("Waiting for M-PESA confirmation…")).toBeVisible();
  expect(initBody).toMatchObject({ planId: PLAN.id, couponCode: "SAVE25" });
});
