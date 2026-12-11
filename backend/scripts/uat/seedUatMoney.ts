// backend/scripts/uat/seedUatMoney.ts — W7-6 (T-130): LOCAL ONLY. Realistic pay-now money for the Brain's UAT on the
// dev database, through the real API code paths and a FAKE Daraja (no network to Safaricom, no real money):
//   A  a confirmed pay-now booking, paid (held until release)
//   B  a confirmed pay-now booking, paid and released (the UAT lister has an available balance)
//   C  a paid booking cancelled by the guest (an item in the refund queue)
//   +  an approved M-PESA payout method for the UAT lister and one withdrawal request (KES 1,000)
// Every booking says "TEST" in its message; receipts come from the fake Daraja (prefix E2E…). Idempotent: if TEST
// bookings already exist it does nothing. Refuses NODE_ENV=production and any non-local database.
// The in-process API is pointed at the fake Daraja before any module reads the configuration, so the running dev
// server and its real M-PESA settings are never used.
import "dotenv/config";
import http from "http";
import fs from "fs";
import path from "path";
import type { AddressInfo } from "net";
import { startFakeDaraja } from "../../test/e2e/fakeDaraja";

const TEST_NOTE = "TEST — UAT data created by seed:uat-money (fake M-PESA, no real money).";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("seed:uat-money is local only; refusing NODE_ENV=production");
  const db = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1", "::1"].includes(db.hostname)) throw new Error("seed:uat-money refuses a non-local database");

  const fake = await startFakeDaraja();
  const appServer = http.createServer();
  await new Promise<void>((r) => appServer.listen(0, "127.0.0.1", r));
  const port = (appServer.address() as AddressInfo).port;
  // Configuration first, then the app (utils/mpesa reads it at import).
  process.env.MPESA_BASE_URL = fake;
  process.env.MPESA_CALLBACK_URL = `http://127.0.0.1:${port}/api/payments/mpesa/callback/${process.env.MPESA_CALLBACK_TOKEN}`;
  const { createApp } = await import("../../src/app");
  const { default: prisma } = await import("../../src/utils/prisma");
  const { generateToken } = await import("../../src/utils/jwt");
  const { releaseDueEarnings } = await import("../../src/modules/finance/payNowMoney.service");
  appServer.on("request", createApp());
  const base = `http://127.0.0.1:${port}`;

  try {
    if (await prisma.reservation.count({ where: { guestMessage: { contains: "TEST — UAT data" } } })) {
      console.log("[uat-money] TEST bookings already exist; nothing to do");
      return;
    }
    const accountsFile = path.resolve(__dirname, "..", "..", ".uat", "accounts.local.json");
    const accounts = JSON.parse(fs.readFileSync(accountsFile, "utf8")) as Array<{ role: string; email: string; password: string }>;
    const acct = (role: string) => accounts.find((a) => a.role === role)!;
    const user = async (role: string) => prisma.user.findUniqueOrThrow({ where: { email: acct(role).email }, select: { id: true, role: true, tokenVersion: true } });
    const [lister, renter, superA] = await Promise.all([user("LISTER"), user("RENTER"), user("SUPER_ADMIN")]);
    const tok = (u: { id: string; role: string; tokenVersion: number }) => `Bearer ${generateToken({ id: u.id, role: u.role, tv: u.tokenVersion } as never)}`;
    const key = (k: string) => `uatmoney-${k.replace(/[^A-Za-z0-9_-]/g, "_")}-${Date.now()}`;
    async function call(method: string, p: string, auth: string, body?: object, idem?: string) {
      const r = await fetch(`${base}${p}`, { method, headers: { "Content-Type": "application/json", Authorization: auth, ...(idem ? { "Idempotency-Key": idem } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const json = await r.json().catch(() => null);
      if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${JSON.stringify(json)}`);
      return json;
    }

    const stay = await prisma.stayListing.findFirst({ where: { hostId: lister.id, status: "PUBLISHED" }, orderBy: { createdAt: "asc" } });
    if (!stay) throw new Error("the UAT lister has no published stay");
    const nights = Math.max(2, stay.minNights ?? 1);
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

    async function paidBooking(label: string, offset: number) {
      const r = await call("POST", "/api/reservations", tok(renter), { listingId: stay!.id, checkIn: day(offset), checkOut: day(offset + nights), guests: 1, message: `${TEST_NOTE} (${label})` }, key(label));
      const id = r.id as string;
      await call("POST", `/api/host/reservations/${id}/accept`, tok(lister), { paymentMode: "PAY_NOW" });
      await call("POST", `/api/reservations/${id}/pay`, tok(renter), { phone: "0700000999" }, key(`${label}-pay`));
      for (let i = 0; i < 40; i++) {
        const v = await call("GET", `/api/reservations/${id}`, tok(renter));
        if (v.status === "CONFIRMED") return { id, code: v.code as string };
        await new Promise((res) => setTimeout(res, 500));
      }
      throw new Error(`booking ${label} was not confirmed by the fake payment`);
    }

    const a = await paidBooking("A held", 200);
    const b = await paidBooking("B released", 210);
    const c = await paidBooking("C refund", 220);

    // B: release now (its check-in is in the future, so its release date is moved to the past — TEST data only).
    await prisma.reservation.update({ where: { id: b.id }, data: { releaseAt: new Date(Date.now() - 60_000) } });
    await releaseDueEarnings();

    // C: the guest cancels → refund queue item.
    await call("POST", `/api/reservations/${c.id}/cancel`, tok(renter), { reasonCode: "CHANGE_OF_PLANS" });

    // Payout method (approved by the super admin; its 48 h security wait ends now — TEST data only) and a withdrawal.
    let method = await prisma.hostPayoutMethod.findFirst({ where: { hostId: lister.id, active: true } });
    if (!method) {
      const m = await call("POST", "/api/wallet/payout-methods", tok(lister), { type: "MPESA", accountName: "UAT Lister", mpesaPhone: "0700000998", password: acct("LISTER").password });
      method = await prisma.hostPayoutMethod.findUniqueOrThrow({ where: { id: m.id } });
    }
    if (method.nameCheck === "PENDING") await call("POST", `/api/admin/finance/payout-name-checks/${method.id}/approve`, tok(superA));
    await prisma.hostPayoutMethod.update({ where: { id: method.id }, data: { usableFrom: new Date(Date.now() - 60_000) } });
    const w = await call("POST", "/api/wallet/withdrawals", tok(lister), { amountKes: 1000, payoutMethodId: method.id, password: acct("LISTER").password }, key("withdrawal"));

    const wallet = await prisma.hostWallet.findUnique({ where: { hostId: lister.id } });
    console.log(`[uat-money] bookings ${a.code} (held), ${b.code} (released), ${c.code} (cancelled → refund item); withdrawal ${w.status} KES ${w.amountKes}`);
    console.log(`[uat-money] UAT lister wallet: ${JSON.stringify(wallet && { pendingKes: wallet.pendingKes, availableKes: wallet.availableKes, inWithdrawalKes: wallet.inWithdrawalKes })}`);
  } finally {
    await prisma.$disconnect();
    appServer.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("[uat-money] failed:", (e as Error).message);
    process.exit(1);
  });
