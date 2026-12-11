'use client';
import { dateTimeLabel } from '@/lib/format';

import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { CheckCircle2, Clock, Loader2, ShieldAlert, Smartphone } from 'lucide-react';
import { outcomeOf, POLL_INTERVAL_MS, POLL_WINDOW_MS } from './paymentStatus';
import { allowanceLines, type PlanScope } from '@/lib/packages';
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from '@/lib/phone';

/* -------------------- types -------------------- */

export type Plan = {
  id: string;
  name: string;
  price: number;
  durationInDays: number;
  totalListings: number;
  featuredListings: number;
  scope?: PlanScope | null;
  stayListings?: number | null;
  stayFeatured?: number | null;
  isActive: boolean;
};

type Payment = {
  id: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED';
  amount: number;
  externalRef?: string | null;
  transactionCode?: string | null;
  createdAt: string;
  plan?: Plan;
};

type Subscription = {
  id: string;
  isActive: boolean;
  startedAt: string;
  expiresAt: string;
  remainingListings: number;
  remainingFeatured: number;
  plan?: Plan;
};

type InitRes = {
  message: string;
  paymentId: string;
  providerRef?: string | null;
  providerMsg?: string | null;
};

/* -------------------- helpers -------------------- */


/** A new idempotency key per checkout attempt (T-037): 32 hex characters. */
function newAttemptKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fmtDate(d?: string | null) {
  if (!d) return '—';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '—';
  return dateTimeLabel(t);
}

/* -------------------- component -------------------- */

type Stage = 'idle' | 'initiating' | 'waiting' | 'timeout' | 'success' | 'failed' | 'expired' | 'error';

/**
 * The package this payment created or extended (R-L18): the extended one, else the most recently
 * started package of the purchased plan. Never "the soonest-expiring" of all packages.
 */
async function loadUpdatedSubscription(targetSubscriptionId?: string | null, planId?: string | null): Promise<Subscription | null> {
  const subRes = await apiGet<any>('/api/subscriptions/me');
  if (!subRes.ok || !subRes.json) return null;
  const snap = subRes.json?.active ? subRes.json.active : subRes.json;
  const subs: Subscription[] = Array.isArray(snap?.subscriptions) ? [...snap.subscriptions] : [];
  if (targetSubscriptionId) return subs.find((s) => s.id === targetSubscriptionId) ?? null;
  const ofPlan = subs.filter((s) => (s.plan?.id ?? (s as Subscription & { planId?: string }).planId) === planId);
  return ofPlan.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())[0] ?? null;
}

type Quote = {
  planId: string;
  listPriceKes: number;
  discountKes: number;
  payableKes: number;
  coupon: { code: string; description: string | null; percentOff: number | null; amountOff: number | null } | null;
};

export default function CheckoutDialog({
  open,
  onOpenChange,
  plan,
  targetSubscriptionId,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  plan: Plan | null;
  targetSubscriptionId?: string | null;
  onSuccess?: () => void;
}) {

  const [localPhone, setLocalPhone] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [latestSub, setLatestSub] = useState<Subscription | null>(null);
  const [pollRound, setPollRound] = useState(0);

  // §16.7 (T-057): an optional coupon, priced by the server.
  const [couponOpen, setCouponOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [couponErr, setCouponErr] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);

  // Latest props, read inside the polling loop without restarting it.
  const onSuccessRef = useRef(onSuccess);
  const targetRef = useRef(targetSubscriptionId);
  const planIdRef = useRef(plan?.id ?? null);
  onSuccessRef.current = onSuccess;
  targetRef.current = targetSubscriptionId;
  planIdRef.current = plan?.id ?? null;

  const title = plan ? `Pay with M-PESA — ${plan.name}` : 'Pay with M-PESA';
  const amount = quote?.payableKes ?? plan?.price ?? 0;

  /* reset on close */
  useEffect(() => {
    if (!open) {
      setStage('idle');
      setPaymentId(null);
      setErr(null);
      setLatestSub(null);
      setLocalPhone('');
      setCouponOpen(false);
      setCouponInput('');
      setQuote(null);
      setCouponErr(null);
    }
  }, [open]);

  // A quote belongs to one package.
  useEffect(() => {
    setQuote(null);
    setCouponErr(null);
  }, [plan?.id]);

  async function applyCoupon() {
    if (!plan) return;
    const code = couponInput.trim();
    if (!code) return;
    setQuoting(true);
    setCouponErr(null);
    const body: { planId: string; couponCode: string; targetSubscriptionId?: string } = { planId: plan.id, couponCode: code };
    if (targetSubscriptionId) body.targetSubscriptionId = targetSubscriptionId;
    const res = await apiPost<Quote>('/api/payments/quote', body);
    setQuoting(false);
    const data = (res.json ?? (res as { data?: unknown }).data) as (Quote & { message?: string }) | null;
    if (res.ok && data?.coupon) {
      setQuote(data);
    } else {
      setQuote(null);
      setCouponErr(data?.message || 'This coupon could not be applied.');
    }
  }

  function removeCoupon() {
    setQuote(null);
    setCouponInput('');
    setCouponErr(null);
  }

  /* -------------------- STK init -------------------- */

  async function startStk() {
    setErr(null);
    setLatestSub(null);

    if (!plan) {
      setErr('Please choose a package first.');
      return;
    }

    const fullPhone = normaliseKenyanMsisdn(localPhone);
    if (!fullPhone) {
      setErr(KENYAN_PHONE_HINT);
      return;
    }

    try {
      setStage('initiating');

      const payload: { planId: string; phone: string; targetSubscriptionId?: string; couponCode?: string } = {
        planId: plan.id,
        phone: fullPhone,
      };
      // include targetSubscriptionId only when extending
      if (targetSubscriptionId) payload.targetSubscriptionId = targetSubscriptionId;
      if (quote?.coupon) payload.couponCode = quote.coupon.code;

      // One key per "Send prompt" click: a network retry of this click is recognised by the server,
      // while a later click is a new purchase attempt (T-037).
      const res = await apiPost<InitRes>('/api/payments/mpesa/init', payload, {
        headers: { 'Idempotency-Key': newAttemptKey() },
      });

      if (!res.ok || !res.json?.paymentId) {
        const body = (res.json ?? (res as { data?: unknown }).data) as { code?: string; message?: string } | null;
        setStage('error');
        if (body?.code?.startsWith('COUPON_')) {
          setQuote(null);
          setErr(body.message || 'This coupon can no longer be used.');
          return;
        }
        setErr('We could not send the M-PESA prompt. Please check your number and try again.');
        return;
      }

      setPaymentId(res.json.paymentId);
      setStage('waiting');
    } catch {
      setStage('error');
      setErr('We could not send the M-PESA prompt. Please try again.');
    }
  }

  /* -------------------- automatic confirmation -------------------- */
  // While waiting: check /api/payments/mine now and every 3 s, for up to 3 minutes.
  // SUCCESS counts with or without a receipt (reconcile-confirmed payments have none).

  useEffect(() => {
    if (stage !== 'waiting' || !paymentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + POLL_WINDOW_MS;

    const tick = async () => {
      try {
        const mine = await apiGet<Payment[]>('/api/payments/mine');
        if (cancelled) return;
        const match = (mine.json || []).find((p) => p.id === paymentId);
        const outcome = outcomeOf(match?.status);
        if (outcome === 'success') {
          const sub = await loadUpdatedSubscription(targetRef.current, planIdRef.current).catch(() => null);
          if (cancelled) return;
          setLatestSub(sub);
          setStage('success');
          onSuccessRef.current?.();
          return;
        }
        if (outcome === 'failed' || outcome === 'expired') {
          setStage(outcome);
          return;
        }
      } catch {
        // a network hiccup: keep waiting until the deadline
      }
      if (cancelled) return;
      if (Date.now() >= deadline) {
        setStage('timeout');
        return;
      }
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    };

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [stage, paymentId, pollRound]);

  function checkAgain() {
    setStage('waiting');
    setPollRound((r) => r + 1);
  }

  const busy = stage === 'initiating' || stage === 'waiting' || stage === 'timeout' || stage === 'success';

  const badge = (() => {
    if (stage === 'success') return <Badge className="bg-green-100 text-green-700">PAID</Badge>;
    if (stage === 'failed' || stage === 'error') return <Badge className="bg-red-100 text-red-700">NOT PAID</Badge>;
    if (stage === 'expired') return <Badge className="bg-red-100 text-red-700">EXPIRED</Badge>;
    if (stage === 'initiating' || stage === 'waiting' || stage === 'timeout')
      return <Badge className="bg-yellow-100 text-yellow-800">PENDING</Badge>;
    return <Badge className="bg-gray-100 text-gray-700">READY</Badge>;
  })();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-3">
            <span className="truncate">{title}</span>
            {badge}
          </DialogTitle>
          <DialogDescription>
            Send the prompt, then approve it on your phone. We confirm the payment automatically.
            {targetSubscriptionId ? (
              <span className="block mt-1 text-xs text-gray-600">
                You’re extending an existing package.
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-xl border bg-white p-4">
            <div className="flex justify-between gap-3">
              <div>
                <div className="text-sm text-gray-600">Plan</div>
                <div className="font-semibold">{plan?.name ?? '—'}</div>
                <div className="mt-1 text-xs text-gray-600">
                  {plan ? [`${plan.durationInDays} days`, ...allowanceLines(plan)].join(' • ') : null}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm text-gray-600">Amount</div>
                {quote && quote.discountKes > 0 ? (
                  <div className="text-sm text-gray-600 line-through" aria-label={`Price before the coupon: KES ${quote.listPriceKes}`}>
                    KES {quote.listPriceKes}
                  </div>
                ) : null}
                <div className="text-2xl font-bold text-[#004AAD]">KES {amount}</div>
              </div>
            </div>

            <div className="mt-3">
              {quote?.coupon ? (
                <div className="flex items-center justify-between gap-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-900">
                  <span>
                    Coupon <b>{quote.coupon.code}</b> applied: KES {quote.discountKes} off
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={removeCoupon} disabled={busy}>
                    Remove
                  </Button>
                </div>
              ) : couponOpen ? (
                <div className="space-y-1">
                  <Label htmlFor="coupon-code">Coupon code</Label>
                  <div className="flex gap-2">
                    <Input
                      id="coupon-code"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value)}
                      placeholder="e.g. WELCOME10"
                      autoComplete="off"
                      disabled={busy}
                    />
                    <Button type="button" variant="outline" onClick={applyCoupon} disabled={busy || quoting || !couponInput.trim()}>
                      {quoting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Apply'}
                    </Button>
                  </div>
                  {couponErr && (
                    <p role="alert" className="text-sm text-red-700">
                      {couponErr}
                    </p>
                  )}
                </div>
              ) : (
                <button type="button" className="text-sm font-medium text-[#004AAD] underline" onClick={() => setCouponOpen(true)} disabled={busy}>
                  Have a coupon code?
                </button>
              )}
            </div>

            <Separator className="my-3" />

            <Label htmlFor="checkout-phone">M-PESA number</Label>
            <div className="flex gap-2">
              <div className="flex items-center gap-1 w-full">
                <div className="relative flex-1">
                  <Smartphone className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                  <Input
                    id="checkout-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={localPhone}
                    onChange={(e) => setLocalPhone(e.target.value)}
                    className="pl-9"
                    placeholder="0712 345 678"
                    aria-describedby="checkout-phone-help"
                  />
                </div>
              </div>

              <Button
                className="bg-[#004AAD] hover:bg-[#00398a]"
                onClick={startStk}
                disabled={busy}
              >
                {stage === 'initiating' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send prompt'}
              </Button>
            </div>
            <p id="checkout-phone-help" className="text-xs text-muted-foreground">07…, 01… or +254… all work.</p>
          </div>

          <div aria-live="polite" className="space-y-3">
            {stage === 'waiting' && (
              <div className="rounded-xl border bg-blue-50 px-4 py-3 text-sm text-blue-800 flex gap-2">
                <Loader2 className="h-4 w-4 mt-0.5 animate-spin" />
                <div>
                  <div className="font-semibold">Waiting for M-PESA confirmation…</div>
                  <div className="mt-1 text-xs">
                    Approve the prompt on your phone and enter your M-PESA PIN. This updates automatically.
                  </div>
                </div>
              </div>
            )}

            {stage === 'timeout' && (
              <div className="rounded-xl border bg-gray-50 px-4 py-3 text-sm text-gray-800 flex gap-2">
                <Clock className="h-4 w-4 mt-0.5" />
                <div>
                  <div className="font-semibold">Confirmation is taking longer than usual</div>
                  <div className="mt-1 text-xs">
                    If you approved the payment, M-PESA may need a few more minutes. Your package is added as soon
                    as the payment is confirmed. You can check again now.
                  </div>
                </div>
              </div>
            )}

            {stage === 'success' && (
              <div className="rounded-xl border bg-green-50 px-4 py-3 text-sm text-green-800">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4" /> Payment received. Your package is active.
                </div>
                {latestSub ? (
                  <div className="mt-1 text-xs">
                    Expires: <b>{fmtDate(latestSub.expiresAt)}</b>
                  </div>
                ) : null}
              </div>
            )}

            {stage === 'failed' && (
              <div className="rounded-xl border bg-red-50 px-4 py-3 text-sm text-red-700 flex gap-2">
                <ShieldAlert className="h-4 w-4 mt-0.5" />
                <div>The payment was not completed, so no package was added. You can send a new prompt.</div>
              </div>
            )}

            {stage === 'expired' && (
              <div className="rounded-xl border bg-red-50 px-4 py-3 text-sm text-red-700 flex gap-2">
                <ShieldAlert className="h-4 w-4 mt-0.5" />
                <div>The payment request expired before it was approved. You can send a new prompt.</div>
              </div>
            )}

            {err && (
              <div className="rounded-xl border bg-red-50 px-4 py-3 text-sm text-red-700 flex gap-2">
                <ShieldAlert className="h-4 w-4 mt-0.5" />
                <div>{err}</div>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {stage === 'success' ? 'Close' : 'Cancel'}
          </Button>

          {stage === 'timeout' ? (
            <Button onClick={checkAgain} className="bg-[#004AAD] hover:bg-[#00398a]">
              Check again
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}