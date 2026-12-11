// backend/src/utils/mpesa.ts
import axios from "axios";
import { logger } from "../lib/logger";
import { env } from "../config/env";
import prisma from "./prisma";

/**
 * Environment
 */
const {
  MPESA_CONSUMER_KEY,
  MPESA_CONSUMER_SECRET,
  MPESA_SHORT_CODE,      
  MPESA_PASSKEY,
  MPESA_CALLBACK_URL,
  MPESA_BASE_URL,
  MPESA_TILL_NUMBER,     
} = env;

if (
  !MPESA_CONSUMER_KEY ||
  !MPESA_CONSUMER_SECRET ||
  !MPESA_SHORT_CODE ||
  !MPESA_PASSKEY ||
  !MPESA_CALLBACK_URL
) {
  logger.warn("[M-PESA] missing one or more M-PESA settings; STK push will fail");
}

/**
 * Helpers
 */
/**
 * T-051 (R-M13, SC-12): the Daraja timestamp (YYYYMMDDHHmmss) in Africa/Nairobi time, whatever the
 * server's time zone (production runs in UTC). Before: the server's local time.
 */
const NAIROBI = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Nairobi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
export function darajaTimestamp(now: Date = new Date()): string {
  const part = Object.fromEntries(NAIROBI.formatToParts(now).map((x) => [x.type, x.value]));
  return `${part.year}${part.month}${part.day}${part.hour}${part.minute}${part.second}`;
}
const timestamp = () => darajaTimestamp();

const stkPassword = (ts: string) =>
  Buffer.from(`${MPESA_SHORT_CODE}${MPESA_PASSKEY}${ts}`).toString("base64");

/**
 * T-051 (R-M13): the Daraja access token is cached until 60 s before it expires (`expires_in`,
 * seconds). Before: a new token for every STK push and query. Concurrent callers share one
 * request. Without a usable `expires_in` the token is not cached (fetched again next time).
 */
const TOKEN_MARGIN_MS = 60_000;
let tokenCache: { token: string; refreshAt: number } | null = null;
let tokenInFlight: Promise<string> | null = null;

async function fetchAccessToken(): Promise<string> {
  const url = `${MPESA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`;
  const auth = Buffer.from(`${MPESA_CONSUMER_KEY}:${MPESA_CONSUMER_SECRET}`).toString("base64");
  const res = await axios.get(url, {
    headers: { Authorization: `Basic ${auth}` },
  });
  const token = res.data?.access_token as string;
  const ttlMs = Number(res.data?.expires_in) * 1000;
  tokenCache = token && Number.isFinite(ttlMs) && ttlMs > TOKEN_MARGIN_MS ? { token, refreshAt: Date.now() + ttlMs - TOKEN_MARGIN_MS } : null;
  return token;
}

async function getAccessToken(): Promise<string> {
  if (tokenCache && Date.now() < tokenCache.refreshAt) return tokenCache.token;
  tokenInFlight ??= fetchAccessToken().finally(() => {
    tokenInFlight = null;
  });
  return tokenInFlight;
}

/** Tests only: forget the cached token. */
export function resetDarajaTokenCache() {
  tokenCache = null;
  tokenInFlight = null;
}

/**
 * Initiate STK Push (Buy Goods / Till)
 * NOTE: Payment row should already exist. We update externalRef on that Payment.
 */
export async function initiateStkPush(params: {
  paymentId: string;
  planId: string;
  amount: number;
  phone: string; // 2547XXXXXXXX / 2541XXXXXXXX
}): Promise<{
  CheckoutRequestID?: string;
  CustomerMessage?: string;
  MerchantRequestID?: string;
  ResponseDescription?: string;
}> {
  const { paymentId, planId, amount, phone } = params;

  // Ensure plan exists (for labels only)
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
  if (!plan) throw new Error("Subscription plan not found");

  const ts = timestamp();
  const token = await getAccessToken();

  // For Buy Goods STK, PartyB should be the Till number.
  // If MPESA_TILL_NUMBER isn't set, we fall back to MPESA_SHORT_CODE.
  const partyB = Number(MPESA_TILL_NUMBER || MPESA_SHORT_CODE);
  //const partyB = Number(MPESA_SHORT_CODE);


  const payload = {
    BusinessShortCode: Number(MPESA_SHORT_CODE),
    Password: stkPassword(ts),
    Timestamp: ts,

    // Till / Buy Goods
    TransactionType: "CustomerBuyGoodsOnline",

    //Paybill
    //TransactionType: "CustomerPayBillOnline",


    Amount: amount,
    PartyA: phone,
    PartyB: partyB,
    PhoneNumber: phone,

    CallBackURL: MPESA_CALLBACK_URL,

    // keep short and safe
    AccountReference: `PLAN-${plan.name}`.slice(0, 12),
    TransactionDesc: `Subscription ${plan.name}`.slice(0, 32),
  };

  const url = `${MPESA_BASE_URL}/mpesa/stkpush/v1/processrequest`;

  const res = await axios.post(url, payload, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const { CheckoutRequestID, MerchantRequestID, CustomerMessage, ResponseDescription, ResponseCode } = res.data || {};

  // Save external reference(s) to the EXISTING payment row, with Daraja's answer to the push (A-60, for support)
  await prisma.payment.update({
    where: { id: paymentId },
    data: {
      externalRef: CheckoutRequestID ?? MerchantRequestID ?? null,
      stkResponseCode: ResponseCode != null ? String(ResponseCode) : null,
      stkResponseDesc: String(CustomerMessage ?? ResponseDescription ?? "").slice(0, 300) || null,
    },
  });
  logger.info({ paymentId, responseCode: ResponseCode, customerMessage: CustomerMessage }, "[mpesa] STK sent (package)");

  return { CheckoutRequestID, MerchantRequestID, CustomerMessage, ResponseDescription };
}

/**
 * W6 (A-55, spec §2): STK push for a pay-now booking. Same Daraja account, callback URL (token path) and
 * request shape as packages; the account reference is the booking code. Returns the Daraja ids; the caller
 * stores them on its StayPayment row. Throws on a network or HTTP error (the caller marks the attempt FAILED).
 */
export async function initiateStayStkPush(params: { amount: number; phone: string; accountReference: string; description: string }): Promise<{ CheckoutRequestID?: string; MerchantRequestID?: string; CustomerMessage?: string; ResponseCode?: string; ResponseDescription?: string }> {
  const ts = timestamp();
  const token = await getAccessToken();
  const payload = {
    BusinessShortCode: Number(MPESA_SHORT_CODE),
    Password: stkPassword(ts),
    Timestamp: ts,
    TransactionType: "CustomerBuyGoodsOnline",
    Amount: params.amount,
    PartyA: params.phone,
    PartyB: Number(MPESA_TILL_NUMBER || MPESA_SHORT_CODE),
    PhoneNumber: params.phone,
    CallBackURL: MPESA_CALLBACK_URL,
    AccountReference: params.accountReference.slice(0, 12),
    TransactionDesc: params.description.slice(0, 32),
  };
  const res = await axios.post(`${MPESA_BASE_URL}/mpesa/stkpush/v1/processrequest`, payload, { headers: { Authorization: `Bearer ${token}` }, timeout: 20_000 });
  const { CheckoutRequestID, MerchantRequestID, CustomerMessage, ResponseCode, ResponseDescription } = res.data || {};
  return { CheckoutRequestID, MerchantRequestID, CustomerMessage, ResponseCode, ResponseDescription };
}

/**
 * STK Push Query (T-021): asks Daraja for the final result of an STK request.
 * Never throws: a network/HTTP error, a timeout or "still processing" is INDETERMINATE,
 * and the caller then leaves the payment PENDING (the reconcile job asks again later).
 */
export type StkQueryResult =
  | { kind: "RESULT"; resultCode: number; resultDesc: string }
  | { kind: "INDETERMINATE"; reason: string };

export async function queryStkStatus(checkoutRequestId: string): Promise<StkQueryResult> {
  try {
    const ts = timestamp();
    const token = await getAccessToken();
    const res = await axios.post(
      `${MPESA_BASE_URL}/mpesa/stkpushquery/v1/query`,
      {
        BusinessShortCode: Number(MPESA_SHORT_CODE),
        Password: stkPassword(ts),
        Timestamp: ts,
        CheckoutRequestID: checkoutRequestId,
      },
      { headers: { Authorization: `Bearer ${token}` }, timeout: 10_000 }
    );
    return interpretStkQueryResponse(res.data);
  } catch (err) {
    // e.g. HTTP 500 "The transaction is being processed", timeouts, DNS errors
    const e = err as { response?: { status?: number } };
    return { kind: "INDETERMINATE", reason: e?.response?.status ? `provider HTTP ${e.response.status}` : "unreachable" };
  }
}

/**
 * W6c / A-60: how long an STK prompt may still reach the phone and be answered. M-PESA can send a timeout-type
 * failure callback (1037 "DS timeout user cannot be reached", 1038, …) within 18–30 s while the prompt is still on
 * its way (live test 6 Dec 2026). Inside this window such answers are PROVISIONAL; answers only the payer can
 * give (1 insufficient funds, 1032 cancelled, 2001 wrong PIN) are final at once. After the window the reconcile
 * job or STK Query decides. A technical bound fixed in code (A-58). Used by package checkout and stay pay.
 */
export const STK_PROMPT_WINDOW_MS = 90_000;
export const STK_PAYER_ANSWERS: ReadonlySet<number> = new Set([1, 1032, 2001]);
/** True when a non-zero result for a prompt created at `createdAt` is only provisional (inside the window). */
export function isProvisionalFailure(resultCode: number, createdAt: Date, now = Date.now()): boolean {
  return resultCode !== 0 && !STK_PAYER_ANSWERS.has(resultCode) && now - createdAt.getTime() < STK_PROMPT_WINDOW_MS;
}

/** ResultCode Daraja uses for "the transaction is still under processing". */
export const STK_STILL_PROCESSING_CODE = 4999;
const STILL_PROCESSING_TEXT = /(being|still|under)\s+(being\s+)?process/i;

/**
 * Maps a 200 STK Query body to a result. "Still processing" answers (ResultCode 4999, or a
 * ResultDesc/errorMessage saying the transaction is being/still processed) are INDETERMINATE,
 * never a result (W1-15, Brain review H-020).
 */
export function interpretStkQueryResponse(data: unknown): StkQueryResult {
  const d = (data ?? {}) as { ResultCode?: unknown; ResultDesc?: unknown; errorMessage?: unknown };
  const desc = String(d.ResultDesc ?? "");
  const errorMessage = String(d.errorMessage ?? "");
  if (STILL_PROCESSING_TEXT.test(desc) || STILL_PROCESSING_TEXT.test(errorMessage)) {
    return { kind: "INDETERMINATE", reason: "still processing" };
  }
  const code = Number(d.ResultCode);
  if (d.ResultCode === undefined || d.ResultCode === null || d.ResultCode === "" || !Number.isFinite(code)) {
    return { kind: "INDETERMINATE", reason: "no ResultCode in query response" };
  }
  if (code === STK_STILL_PROCESSING_CODE) {
    return { kind: "INDETERMINATE", reason: "still processing" };
  }
  return { kind: "RESULT", resultCode: code, resultDesc: desc };
}
