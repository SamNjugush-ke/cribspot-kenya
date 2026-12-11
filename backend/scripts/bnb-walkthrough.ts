// npm run walkthrough:bnb — the Brain's BnB live checks as a repeatable script (W3 close-out).
// Runs against the RUNNING local backend (default http://localhost:4000; override with
// WALKTHROUGH_BASE_URL, local hosts only), signs in with the UAT accounts from
// backend/.uat/accounts.local.json, and prints one "PASS/FAIL <check>" line per check.
// Never prints passwords, tokens or personal data; payment values are masked. Refuses NODE_ENV=production.
// Reads allowance numbers from the local database of backend/.env (the same one the backend uses).
import "dotenv/config";
import fs from "fs";
import path from "path";

if (process.env.NODE_ENV === "production") {
  console.error("[walkthrough] refusing to run with NODE_ENV=production");
  process.exit(2);
}
const BASE = (process.env.WALKTHROUGH_BASE_URL || "http://localhost:4000").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  console.error("[walkthrough] refusing a non-local base URL");
  process.exit(2);
}

type Cred = { role: string; email: string; password: string };
type Res = { status: number; body: any; text: string };

const results: { ok: boolean; name: string; info?: string }[] = [];
function check(name: string, ok: boolean, info?: string) {
  results.push({ ok, name, info });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${info ? `  (${info})` : ""}`);
}
const mask = (v: unknown) => {
  const s = String(v ?? "");
  return s.length <= 2 ? "**" : `${"*".repeat(Math.max(2, s.length - 2))}${s.slice(-2)}`;
};

async function call(method: string, p: string, token?: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const h: Record<string, string> = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const r = await fetch(BASE + p, { method, headers: h, body: payload });
  const text = await r.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, body: parsed, text };
}

const ymdNairobi = (offsetDays: number) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
  return new Date(new Date(`${today}T00:00:00Z`).getTime() + offsetDays * 86_400_000).toISOString().slice(0, 10);
};
const key = () => `walk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const haversine = (a: [number, number], b: [number, number]) => {
  const R = 6_371_000;
  const r = (d: number) => (d * Math.PI) / 180;
  const x = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

async function main() {
  const creds: Cred[] = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", ".uat", "accounts.local.json"), "utf8"));
  const login = async (role: string) => {
    const c = creds.find((x) => x.role === role);
    if (!c) throw new Error(`UAT ${role} missing (run npm run seed:uat)`);
    const r = await call("POST", "/api/auth/login", null, { email: c.email, password: c.password });
    if (r.status !== 200 || !r.body?.token) throw new Error(`UAT ${role} could not sign in (status ${r.status})`);
    return r.body.token as string;
  };
  const [LISTER, RENTER, AGENT, ADMIN] = [await login("LISTER"), await login("RENTER"), await login("AGENT"), await login("ADMIN")];
  const { default: prisma } = await import("../src/utils/prisma");
  const listerId = (await prisma.user.findUniqueOrThrow({ where: { email: creds.find((c) => c.role === "LISTER")!.email }, select: { id: true } })).id;
  const stayRemaining = async () =>
    (await prisma.subscription.findMany({ where: { userId: listerId, isActive: true, expiresAt: { gt: new Date() }, plan: { scope: { in: ["BNB", "MIXED"] } } }, select: { remainingStayListings: true } })).reduce((s, x) => s + x.remainingStayListings, 0);

  if ((await stayRemaining()) < 1) {
    console.error("[walkthrough] The UAT lister has no BnB listing allowance left (each run uses one; archiving never returns it, A-31).");
    console.error("[walkthrough] Run `npm run seed:uat -- --top-up` and try again.");
    process.exit(2);
  }
  let stayId = "";
  let methodId = "";
  const openRequests: string[] = [];
  try {
    // 1
    const stays = await call("GET", "/api/stays");
    const doc = await call("GET", "/docs/openapi.json");
    const ops = doc.body ? Object.values(doc.body.paths as Record<string, object>).reduce((n, p) => n + Object.keys(p).length, 0) : 0;
    const bnbTags = doc.body ? (doc.body.tags as { name: string }[]).filter((t) => t.name.startsWith("BnB:")).length : 0;
    check("1 GET /api/stays 200; OpenAPI ≥255 operations with BnB tags", stays.status === 200 && ops >= 255 && bnbTags > 0, `stays ${stays.status}, ${ops} operations, ${bnbTags} BnB tags`);

    // 2
    const created = await call("POST", "/api/host/stays", LISTER, {
      title: "Walkthrough garden cottage",
      description: "Short.",
      county: "Nairobi",
      area: "Karen",
      nightlyPriceKes: 4500,
      maxGuests: 2,
      mapLink: "https://www.google.com/maps/place/Test/@-1.3192,36.7073,17z",
      estate: "Walkthrough Estate",
      building: "Block W",
      floor: "2",
      houseNumber: "W12",
      checkInDetails: "Key with the caretaker",
      charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 500 }],
    });
    stayId = created.body?.id ?? "";
    check("2a host creates a draft; exact pin parsed from the map link", created.status === 201 && created.body?.exactLat === -1.3192 && created.body?.exactLng === 36.7073, `status ${created.status}`);
    check("2b public GET of the draft → 404", (await call("GET", `/api/stays/${stayId}`)).status === 404);

    // 3
    const before = await stayRemaining();
    const bad = await call("POST", `/api/host/stays/${stayId}/publish`, LISTER);
    check("3a publish without photo / with short description → 400 STAY_QUALITY", bad.status === 400 && bad.body?.error?.code === "STAY_QUALITY", (bad.body?.error?.details ?? []).map((d: { code: string }) => d.code).join(","));
    const form = new FormData();
    form.append("file", new Blob([PNG], { type: "image/png" }), "walkthrough.png");
    const photo = await call("POST", `/api/host/stays/${stayId}/photos`, LISTER, form);
    await call("PATCH", `/api/host/stays/${stayId}`, LISTER, { description: "A quiet garden cottage with a kitchenette, Wi-Fi and parking." });
    const pub = await call("POST", `/api/host/stays/${stayId}/publish`, LISTER);
    const after = await stayRemaining();
    check("3b photo + description → publish 200; one BnB listing allowance used", photo.status === 201 && pub.status === 200 && pub.body?.status === "PUBLISHED" && after === before - 1, `allowance ${before}→${after}`);

    // 2c (needs the published stay)
    const pubView = await call("GET", `/api/stays/${stayId}`);
    const v = pubView.body ?? {};
    // Private text must not appear anywhere; the coordinates are compared by value (the approximate point is
    // only 300–500 m away, so its digits may legitimately start like the exact ones).
    const leaked = ["Walkthrough Estate", "Block W", "W12", "Key with the caretaker"].filter((s) => pubView.text.includes(s));
    const keyLeak = ["exactLat", "exactLng", "estate", "building", "floor", "houseNumber", "checkInDetails", "mapLink"].filter((k) => pubView.text.includes(`"${k}"`));
    if (v.approxLat === -1.3192 && v.approxLng === 36.7073) leaked.push("exact point");
    leaked.push(...keyLeak);
    const dist = typeof v.approxLat === "number" ? haversine([-1.3192, 36.7073], [v.approxLat, v.approxLng]) : -1;
    check("2c public DTO has only the approximate point (300–500 m), no private details", pubView.status === 200 && leaked.length === 0 && !("exactLat" in v) && dist >= 290 && dist <= 510, `${Math.round(dist)} m away; leaked ${leaked.length ? leaked.join(",") : "none"}`);

    // 4
    const method = await call("POST", "/api/host/payment-methods", LISTER, { type: "BANK_TRANSFER", bankName: "Walkthrough Bank", accountName: "UAT Host", bankAccountNumber: "9988776655" });
    methodId = method.body?.id ?? "";
    const renterMethods = await call("GET", "/api/host/payment-methods", RENTER);
    const pubText = (await call("GET", `/api/stays/${stayId}`)).text + (await call("GET", "/api/stays")).text;
    const pubLeak = ["9988776655", "Walkthrough Bank", "bankAccountNumber", "tillNumber", "businessNumber"].some((s) => pubText.includes(s));
    check("4 bank method created; renter 403; no payment data in public or search DTOs", method.status === 201 && renterMethods.status === 403 && !pubLeak, `create ${method.status}, renter ${renterMethods.status}`);

    // 5
    const block = await call("POST", `/api/host/stays/${stayId}/blocks`, LISTER, { startDate: ymdNairobi(30), endDate: ymdNairobi(33) });
    const clash = await call("POST", `/api/host/stays/${stayId}/blocks`, LISTER, { startDate: ymdNairobi(32), endDate: ymdNairobi(35) });
    check("5 host block +30..+33 → 201; overlapping block → 409 DATES_UNAVAILABLE", block.status === 201 && clash.status === 409 && clash.body?.error?.code === "DATES_UNAVAILABLE");

    // 6
    const reqBody = { listingId: stayId, checkIn: ymdNairobi(10), checkOut: ymdNairobi(12), guests: 2 };
    const noKey = await call("POST", "/api/reservations", RENTER, reqBody);
    const k = key();
    const r1 = await call("POST", "/api/reservations", RENTER, reqBody, { "Idempotency-Key": k });
    const replay = await call("POST", "/api/reservations", RENTER, reqBody, { "Idempotency-Key": k });
    const rid = r1.body?.id ?? "";
    check("6a no Idempotency-Key → 400; with key → 201 REQUESTED; replay → same reservation", noKey.status === 400 && r1.status === 201 && r1.body?.status === "REQUESTED" && replay.status === 200 && replay.body?.id === rid, `${noKey.status}/${r1.status}/${replay.status}`);
    const par = { ...reqBody, checkIn: ymdNairobi(40), checkOut: ymdNairobi(42) };
    const [p1, p2] = await Promise.all([call("POST", "/api/reservations", RENTER, par, { "Idempotency-Key": key() }), call("POST", "/api/reservations", RENTER, par, { "Idempotency-Key": key() })]);
    const statuses = [p1.status, p2.status].sort();
    for (const p of [p1, p2]) if (p.status === 201) openRequests.push(p.body.id);
    check("6b two parallel requests for the same dates → exactly one 201, the other 409", statuses[0] === 201 && statuses[1] === 409, statuses.join("/"));

    // 7
    const early = await call("GET", `/api/reservations/${rid}/payment-instructions`, RENTER);
    const acc = await call("POST", `/api/host/reservations/${rid}/accept`, LISTER, { paymentMode: "PAY_NOW" });
    const instr = await call("GET", `/api/reservations/${rid}/payment-instructions`, RENTER);
    const bank = (instr.body?.methods ?? []).find((m: { type: string }) => m.type === "BANK_TRANSFER");
    const mid = await call("GET", `/api/reservations/${rid}`, RENTER);
    check("7a no instructions before acceptance; accept PAY_NOW → AWAITING_PAYMENT; instructions then shown; exact location still hidden",
      early.status === 409 && acc.body?.status === "AWAITING_PAYMENT" && instr.status === 200 && bank?.bankAccountNumber === "9988776655" && mid.body?.privateDetails === null,
      `bank no. ${mask(bank?.bankAccountNumber)}`);
    const sub = await call("POST", `/api/reservations/${rid}/payment-submitted`, RENTER, { reference: "WALK123456" });
    const conf = await call("POST", `/api/host/reservations/${rid}/confirm-payment`, LISTER);
    const full = await call("GET", `/api/reservations/${rid}`, RENTER);
    const agentGuest = await call("GET", `/api/reservations/${rid}`, AGENT);
    const agentHost = await call("GET", `/api/host/reservations/${rid}`, AGENT);
    check("7b reference → PAYMENT_SUBMITTED; host confirms → CONFIRMED; renter sees exact pin and private details; agent 403/404",
      sub.body?.status === "PAYMENT_SUBMITTED" && conf.body?.status === "CONFIRMED" && full.body?.privateDetails?.exactLat === -1.3192 && full.body?.privateDetails?.estate === "Walkthrough Estate" && [403, 404].includes(agentGuest.status) && [403, 404].includes(agentHost.status),
      `agent ${agentGuest.status}/${agentHost.status}`);

    // 8
    const cancel = await call("POST", `/api/reservations/${rid}/cancel`, RENTER, { wasPaid: true, guestExpectsReversal: true });
    const rev = await call("POST", `/api/host/reservations/${rid}/record-reversal`, LISTER, { reversalReference: "WALKREV123" });
    const conf2 = await call("POST", `/api/reservations/${rid}/refund-confirmation`, RENTER, { received: true });
    const again = await call("POST", "/api/reservations", RENTER, reqBody, { "Idempotency-Key": key() });
    const withdraw = again.status === 201 ? await call("POST", `/api/reservations/${again.body.id}/cancel`, RENTER, {}) : null;
    check("8 cancel with refund questions → reversal recorded → CANCELLATION_REFUND_PENDING → renter confirms → REFUNDED; dates bookable again",
      cancel.body?.status === "CANCELLATION_REFUND_PENDING" && rev.body?.status === "CANCELLATION_REFUND_PENDING" && conf2.body?.status === "REFUNDED" && again.status === 201 && withdraw?.body?.status === "CANCELLED_BY_GUEST",
      `refund entitled KES ${cancel.body?.cancellation?.refundEntitledKes ?? "?"}`);

    // 9
    const settings = await call("GET", "/api/admin/bnb/settings", ADMIN);
    const review = settings.body?.hostCancellationReview ?? { count: 3, days: 90 };
    const off = await call("PUT", "/api/admin/bnb/settings", ADMIN, { enabled: false, hostCancellationReview: review });
    let offStays = 0;
    let offReq = 0;
    try {
      offStays = (await call("GET", "/api/stays")).status;
      offReq = (await call("POST", "/api/reservations", RENTER, { ...reqBody, checkIn: ymdNairobi(50), checkOut: ymdNairobi(51) }, { "Idempotency-Key": key() })).status;
    } finally {
      // Always switch back on, even if a check above failed.
      const row = await prisma.systemSetting.findFirst();
      if (row) await prisma.systemSetting.update({ where: { id: row.id }, data: { config: { ...((row.config ?? {}) as object), bnb: { enabled: true, hostCancellationReview: review } } } });
    }
    const on = (await call("GET", "/api/stays")).status;
    check("9 admin turns BnB off → /api/stays 404 and requests refused; back on → 200", off.status === 200 && offStays === 404 && offReq === 404 && on === 200, `off ${offStays}/${offReq}, on ${on}`);
  } finally {
    // 10 clean-up
    for (const id of openRequests) await call("POST", `/api/reservations/${id}/cancel`, RENTER, {});
    const arch = stayId ? await call("DELETE", `/api/host/stays/${stayId}`, LISTER) : null;
    if (methodId) await call("DELETE", `/api/host/payment-methods/${methodId}`, LISTER);
    const remaining = await stayRemaining();
    check("10 clean-up: open requests withdrawn, test stay archived, test payment method removed", !stayId || arch?.status === 200, `BnB listing allowance left ${remaining} (archiving does not return it, A-31)`);
    await prisma.$disconnect();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`[walkthrough] ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`FAIL walkthrough aborted: ${e instanceof Error ? e.message : "error"}`);
  process.exit(1);
});
