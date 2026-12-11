// W6c: one Kenyan mobile-number standard everywhere (owner: "be keen on standardisation of the format").
// The backend (src/lib/phone.ts) and frontend (frontend/src/lib/phone.ts) copies must agree on every case, and every
// server path that takes a phone uses the shared function.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as be from "../src/lib/phone";
import * as fe from "../../frontend/src/lib/phone";

const VALID: Array<[string, string]> = [
  ["0712345678", "254712345678"],
  ["0712 345 678", "254712345678"],
  ["0712-345-678", "254712345678"],
  ["(0712) 345 678", "254712345678"],
  ["0110000000", "254110000000"],
  ["0110 000 000", "254110000000"],
  ["712345678", "254712345678"],
  ["110000000", "254110000000"],
  ["254712345678", "254712345678"],
  ["254110000000", "254110000000"],
  ["+254712345678", "254712345678"],
  ["+254 712 345 678", "254712345678"],
  ["+254-110-000-000", "254110000000"],
  ["00254712345678", "254712345678"],
  ["  0729.866.328 ", "254729866328"],
];
const INVALID = [
  "", "   ", "0812345678", "0212345678", "071234567", "07123456789", "2547123456789", "254812345678", "+255712345678",
  "0712abc678", "07-12-34-56-7x", "712+345678", "+254 (0)712? ", "phone", "12345", "+", "0000000000",
];

describe("normaliseKenyanMsisdn (shared standard)", () => {
  it("accepts every Kenyan mobile form and outputs 2547…/2541…", () => {
    for (const [input, out] of VALID.filter(([, o]) => o)) {
      expect(be.normaliseKenyanMsisdn(input), input).toBe(out);
      expect(fe.normaliseKenyanMsisdn(input), `frontend ${input}`).toBe(out);
    }
  });
  it("rejects anything else, the same way in the frontend", () => {
    for (const input of INVALID) {
      expect(be.normaliseKenyanMsisdn(input), input).toBeNull();
      expect(fe.normaliseKenyanMsisdn(input), `frontend ${input}`).toBeNull();
    }
    expect(be.normaliseKenyanMsisdn(undefined)).toBeNull();
    expect(be.normaliseKenyanMsisdn({})).toBeNull();
  });
  it("displays as +254 7XX XXX XXX, masked where needed; the message names the accepted forms", () => {
    expect(be.formatKenyanPhone("0712345678")).toBe("+254 712 345 678");
    expect(be.formatKenyanPhone("254110000000")).toBe("+254 110 000 000");
    expect(fe.formatKenyanPhone("0712345678")).toBe("+254 712 345 678");
    expect(be.maskKenyanPhone("254712345678")).toBe("+254 7•• ••• 678");
    expect(fe.maskKenyanPhone("254712345678")).toBe("+254 7•• ••• 678");
    expect(be.KENYAN_PHONE_HINT).toBe(fe.KENYAN_PHONE_HINT);
    expect(be.KENYAN_PHONE_HINT).toMatch(/07.*01|0110/);
    expect(be.KENYAN_PHONE_HINT).toMatch(/\+254/);
    expect(fe.phoneFieldError("0712 345 678")).toBeNull();
    expect(fe.phoneFieldError("0812345678")).toBe(fe.KENYAN_PHONE_HINT);
  });
  it("is the only phone normaliser in the server: package checkout, stay pay, profiles, signup, payout and payment methods, contact reveal, seeds", () => {
    const src = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
    const users = [
      "src/controllers/payments.controller.ts",
      "src/controllers/auth.controller.ts",
      "src/controllers/user.controller.ts",
      "src/modules/stays/stayPayment.service.ts",
      "src/modules/finance/wallet.service.ts",
      "src/modules/stays/paymentMethods.ts",
      "src/modules/properties/contactReveal.service.ts",
      "scripts/uat/seedUat.ts",
    ];
    for (const f of users) expect(src(f), f).toMatch(/normaliseKenyanMsisdn/);
    // No other hand-rolled 2547/07 rule left behind.
    for (const f of users) expect(src(f), f).not.toMatch(/\^0\[17\]\\d\{8\}|\^254\\d\{9\}|\^0\\d\{9\}/);
  });
});
