// frontend/src/lib/phone.ts — W6c: the ONE Kenyan mobile-number standard, same rules as backend/src/lib/phone.ts
// (backend/test/phone.test.ts runs both over the same cases).
//
// Accepted input (spaces, dashes, dots and brackets ignored):
//   07XXXXXXXX · 01XXXXXXXX · 7XXXXXXXX · 1XXXXXXXX · 2547XXXXXXXX · 2541XXXXXXXX · +2547… · +2541… · 00254…
// Sent to the API as 2547XXXXXXXX / 2541XXXXXXXX. Shown as "+254 712 345 678".

/** Plain words naming the accepted forms, for validation messages. */
export const KENYAN_PHONE_HINT = "Enter a Kenyan mobile number, for example 0712 345 678, 0110 000 000 or +254 712 345 678.";

/** A Kenyan mobile as 2547XXXXXXXX / 2541XXXXXXXX, or null when it is not one. */
export function normaliseKenyanMsisdn(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s || s.length > 30) return null;
  if (!/^\+?[\d\s\-.()]+$/.test(s)) return null;
  if (s.indexOf("+") > 0) return null;
  let d = s.replace(/\D/g, "");
  if (d.startsWith("00254")) d = d.slice(2);
  if (/^254[17]\d{8}$/.test(d)) return d;
  if (/^0[17]\d{8}$/.test(d)) return `254${d.slice(1)}`;
  if (/^[17]\d{8}$/.test(d)) return `254${d}`;
  return null;
}

/** "+254 712 345 678" for a stored or typed number; the input unchanged when it is not a Kenyan mobile. */
export function formatKenyanPhone(raw: string | null | undefined): string {
  const n = normaliseKenyanMsisdn(raw ?? "");
  return n ? `+254 ${n.slice(3, 6)} ${n.slice(6, 9)} ${n.slice(9)}` : String(raw ?? "").trim();
}

/** "+254 7•• ••• 678" — enough for a person to recognise their own number. */
export function maskKenyanPhone(raw: string | null | undefined): string {
  const n = normaliseKenyanMsisdn(raw ?? "");
  if (!n) return raw ? "•••" : "";
  return `+254 ${n[3]}•• ••• ${n.slice(9)}`;
}

/** The validation message for a phone field, or null when the value is a Kenyan mobile. */
export function phoneFieldError(raw: string): string | null {
  return normaliseKenyanMsisdn(raw) ? null : KENYAN_PHONE_HINT;
}
