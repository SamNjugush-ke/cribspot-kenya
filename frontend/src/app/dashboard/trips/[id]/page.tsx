'use client';
// frontend/src/app/dashboard/trips/[id]/page.tsx — one BnB booking for its guest (W4-B4, spec §7). Shows the
// status in plain words, the server's deadline, the price snapshot and, only when the API returns them, the
// host's payment details and the private address. Guest actions are exactly the Wave 3 API's: payment
// reference, cancel (with the "was it paid?" questions once a payment may exist), confirm a refund or report
// it missing, open a dispute. CribSpot never takes the payment (A-6). The page accepts the id or the code.
import { ReservationCover } from '@/components/reservations/ReservationCover';
import { formatDays, policySentence, usePlatformRules } from '@/lib/platformRules';
import Link from 'next/link';
import { useLiveRefresh } from '@/lib/useLiveRefresh';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Banknote, KeyRound, MessageSquare, ShieldAlert } from 'lucide-react';
import { apiErrorCode, apiGet, apiPost } from '@/lib/api';
import { dateLabel, dateTimeLabel, kes, plural } from '@/lib/format';
import { notify } from '@/lib/feedback';
import { GUEST_REASONS, guestCan, isCode, newAttemptKey, METHOD_LABEL, PAYMENT_MODE_LABEL, isSettled, refundedNote, statusLine, type Instructions, type Reservation } from '@/lib/reservations';
import { POLICY_TEXT } from '@/lib/stays';
import { Deadline, StatusBadge } from '@/components/reservations/ReservationBits';
import { StayMap } from '@/components/stays/StayMap';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { StatementDialog, YesNo } from '@/components/reservations/Dialogs';
import { formatKenyanPhone, KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from '@/lib/phone';

// W7f (A-65): the Detail archetype (CustTrip): facts on the left; money, actions and the map links on the right.
const card = 'rounded-[18px] border border-[#E8EBF0] bg-white p-4 md:p-5';

export default function TripPage({ params }: { params: { id: string } }) {
  const rules = usePlatformRules();
  const [r, setR] = useState<Reservation | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');
  const [instr, setInstr] = useState<Instructions | null>(null);
  const [dialog, setDialog] = useState<null | 'cancel' | 'dispute' | 'refund-missing'>(null);

  const load = useCallback(async () => {
    let id = params.id;
    if (isCode(id)) {
      const mine = await apiGet<Reservation[]>('/reservations/mine');
      const hit = Array.isArray(mine.data) ? mine.data.find((x) => x.code.toUpperCase() === id.toUpperCase()) : null;
      if (!hit) return setState(mine.ok ? 'missing' : 'error');
      id = hit.id;
    }
    const res = await apiGet<Reservation>(`/reservations/${encodeURIComponent(id)}`);
    if (res.ok && res.data) {
      setR(res.data);
      setState('ok');
      if (guestCan(res.data).seeInstructions) {
        const i = await apiGet<Instructions>(`/reservations/${res.data.id}/payment-instructions`);
        setInstr(i.ok ? i.data : null);
      } else setInstr(null);
    } else setState(res.status === 404 ? 'missing' : 'error');
  }, [params.id]);
  useEffect(() => {
    load();
  }, [load]);
  // CF-1: the overview's "No, it has not arrived" opens the missing-refund dialog here.
  useEffect(() => {
    if (r && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('refund') === 'missing' && guestCan(r).confirmRefund) setDialog('refund-missing');
  }, [r]);

  // W6: while an M-PESA prompt is in flight, check every 3 seconds so the result appears at once.
  const waitingForMpesa = r?.payNow?.latestPayment?.status === 'PENDING';
  useLiveRefresh(load, !!r && !isSettled(r.status), waitingForMpesa ? 3_000 : 20_000);

  if (state === 'loading') return <div className="h-64 animate-pulse rounded-xl bg-secondary" aria-busy="true" />;
  if (state !== 'ok' || !r)
    return (
      <div className={`${card} text-center`}>
        <h1 className="text-xl font-semibold">{state === 'missing' ? 'Booking not found' : 'We could not load this booking'}</h1>
        <Button variant="outline" className="mt-4" asChild>
          <Link href="/dashboard/trips">Back to trips</Link>
        </Button>
      </div>
    );

  const can = guestCan(r);
  const lines = Array.isArray(r.price.lines) ? r.price.lines : [];
  const pd = r.privateDetails;
  const address = pd ? [pd.houseNumber, pd.floor && `Floor ${pd.floor}`, pd.building, pd.estate].filter(Boolean).join(', ') : '';

  return (
    <div className="space-y-5">
      <Link href="/dashboard/trips" className="inline-flex items-center gap-1 text-sm text-brand-blue hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All trips
      </Link>
      <header className={card}>
        <ReservationCover url={r.listing.coverPhotoUrl} className="mb-4 aspect-[21/9] w-full" sizes="(max-width: 1023px) 100vw, 900px" />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{r.listing.title}</h1>
            <p className="text-sm text-muted-foreground">
              Booking code <span className="font-semibold text-foreground">{r.code}</span> · requested {dateTimeLabel(r.createdAt)}
            </p>
          </div>
          <StatusBadge r={r} className="text-sm" />
        </div>
        <p className="mt-3">{statusLine(r, 'guest')}</p>
        {r.declineReason ? <p className="mt-1 text-sm text-muted-foreground">Host&apos;s note: {r.declineReason}</p> : null}
        <div className="mt-3 space-y-1">
          <Deadline label="The host answers by" at={r.deadlines.hostResponseBy} />
          <Deadline label={r.payNow ? 'Pay with M-PESA by' : 'Pay and enter the reference by'} at={r.deadlines.paymentBy} />
          <Deadline label="The host confirms your payment by" at={r.deadlines.hostConfirmationBy} />
        </div>
      </header>

      {can.confirmRefund && <RefundConfirm r={r} onDone={load} onMissing={() => setDialog('refund-missing')} />}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          {showInstructions(r) && <PaymentInstructions r={r} instr={instr} />}
          {can.submitPayment && <PaymentReferenceForm r={r} onDone={load} />}
          {can.payWithMpesa && <PayWithMpesa r={r} onChange={load} />}
          {r.payNow?.paid ? <PaidToCribSpot r={r} /> : null}
          {r.paymentReference ? (
            <p className={`${card} text-sm`}>
              Payment reference you entered: <span className="font-semibold">{r.paymentReference}</span>
            </p>
          ) : null}

          {pd ? (
            <section className={card} aria-labelledby="addr">
              <h2 id="addr" className="mb-2 flex items-center gap-2 text-lg font-semibold">
                <KeyRound className="h-5 w-5 text-brand-blue" aria-hidden /> Address and check-in
              </h2>
              {address ? <p className="font-medium">{address}</p> : null}
              {pd.checkInDetails ? <p className="mt-1 whitespace-pre-line text-sm">{pd.checkInDetails}</p> : null}
              <MapLinks pd={pd} />
              {/* CF-4: full width on phones (the card's padding is cancelled). */}
              <div className="-mx-4 mt-3 md:mx-0">
                <StayMap lat={pd.exactLat} lng={pd.exactLng} exact label={`Exact location of ${r.listing.title}`} />
              </div>
            </section>
          ) : (
            <section className={card}>
              <h2 className="mb-1 text-lg font-semibold">Location</h2>
              <p className="text-sm">{[r.listing.area, r.listing.county].filter(Boolean).join(', ') || 'Kenya'}</p>
              {ENDED.includes(r.status) ? (
                <p className="mt-1 text-xs text-muted-foreground">This booking has ended, so no map or address is shared.</p>
              ) : (
                <>
                  <p className="mt-1 text-xs text-muted-foreground">The exact address and check-in details appear here once your booking is confirmed.</p>
                  <div className="mt-3">
                    <StayMap lat={r.listing.approxLat} lng={r.listing.approxLng} label={`Approximate area of ${r.listing.title}`} />
                  </div>
                </>
              )}
            </section>
          )}

          {r.cancellation ? <CancellationInfo r={r} /> : null}
        </div>

        <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
          <section className={card} aria-labelledby="sum">
            <h2 id="sum" className="mb-2 text-lg font-semibold">
              Your stay
            </h2>
            <dl className="space-y-1.5 text-sm">
              <Row k="Check-in" v={`${dateLabel(r.checkIn)}, from ${r.checkInTime}`} />
              <Row k="Check-out" v={`${dateLabel(r.checkOut)}, by ${r.checkOutTime}`} />
              <Row k="Guests" v={plural(r.guests, 'guest')} />
              {r.paymentMode ? <Row k="Payment" v={PAYMENT_MODE_LABEL[r.paymentMode]} /> : null}
            </dl>
            <dl className="mt-3 space-y-1.5 border-t pt-3 text-sm" aria-label="Price">
              <Row k={`${kes(r.price.nightlyPriceKes)} × ${plural(r.nights, 'night')}`} v={kes(r.price.subtotalKes)} />
              {lines.map((l) => (
                <Row key={`${l.kind}-${l.label}`} k={l.label} v={`${l.kind === 'DISCOUNT' ? '− ' : ''}${kes(l.amountKes)}`} />
              ))}
              <div className="flex justify-between border-t pt-2 text-base font-semibold">
                <dt>Total</dt>
                <dd>{kes(r.price.totalKes)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">
              {POLICY_TEXT[r.cancellationPolicy].name} cancellation: {policySentence(r.policyTerms)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground" data-testid="refund-rule">
              Refunds: {refundAutoText(rules.bnb.timing.refundAutoConfirmDays)}
            </p>
          </section>

          <section className={`${card} space-y-2`}>
            <Button variant="outline" className="w-full" asChild>
              <Link href={`/dashboard/messages?reservation=${encodeURIComponent(r.id)}`}>
                <MessageSquare className="mr-2 h-4 w-4" aria-hidden /> Message the host
              </Link>
            </Button>
            <Button variant="outline" className="w-full" asChild>
              <Link href={`/stays/${encodeURIComponent(r.listing.slug)}`}>View the stay</Link>
            </Button>
            {(can.cancelDirect || can.cancelWithQuestions) && (
              <Button variant="outline" className="w-full border-red-300 text-red-700 hover:bg-red-50" onClick={() => setDialog('cancel')}>
                Cancel booking
              </Button>
            )}
            {can.dispute && (
              <Button variant="ghost" className="w-full" onClick={() => setDialog('dispute')}>
                <ShieldAlert className="mr-2 h-4 w-4" aria-hidden /> Report a problem to CribSpot
              </Button>
            )}
          </section>
        </aside>
      </div>

      <CancelDialog open={dialog === 'cancel'} r={r} onClose={() => setDialog(null)} onDone={load} />
      <DisputeDialog open={dialog === 'dispute'} r={r} onClose={() => setDialog(null)} onDone={load} />
      <RefundMissingDialog open={dialog === 'refund-missing'} r={r} onClose={() => setDialog(null)} onDone={load} />
    </div>
  );
}

/** Booking states in which nothing more is shared with the guest (U-8). */
const ENDED: Reservation['status'][] = ['DECLINED', 'EXPIRED', 'CANCELLATION_REFUND_PENDING', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN', 'REFUNDED'];

/**
 * U-6: the host's payment details are shown only while the guest still has to pay — pay now until the
 * reference is sent; pay on arrival or at checkout while the confirmed stay is ahead or under way.
 */
function showInstructions(r: Reservation) {
  if (!guestCan(r).seeInstructions) return false;
  if (r.paymentMode === 'PAY_NOW') return r.status === 'AWAITING_PAYMENT';
  return r.status === 'CONFIRMED';
}

/** U-7: an "open in maps" link — the host's own map link, or one built from the exact coordinates. */
/** CF-4: "Open in Google Maps" and "Directions", from the exact pin or else the host's stored map link. */
function MapLinks({ pd }: { pd: NonNullable<Reservation['privateDetails']> }) {
  const pin = typeof pd.exactLat === 'number' && typeof pd.exactLng === 'number' ? `${pd.exactLat},${pd.exactLng}` : null;
  const open = pin ? `https://www.google.com/maps/search/?api=1&query=${pin}` : pd.mapLink;
  const directions = pin ? `https://www.google.com/maps/dir/?api=1&destination=${pin}` : pd.mapLink;
  if (!open) return null;
  const cls = 'inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-medium text-brand-blue hover:bg-accent';
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <a href={open} target="_blank" rel="noopener noreferrer" className={cls}>
        Open in Google Maps
      </a>
      <a href={directions!} target="_blank" rel="noopener noreferrer" className={cls}>
        Directions
      </a>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}

function PaymentInstructions({ r, instr }: { r: Reservation; instr: Instructions | null }) {
  const when = r.paymentMode === 'PAY_ON_ARRIVAL' ? 'Pay the host when you arrive.' : r.paymentMode === 'PAY_AT_CHECKOUT' ? 'Pay the host when you check out.' : 'Pay the host now, then enter the payment reference below.';
  return (
    <section className={card} aria-labelledby="pay">
      <h2 id="pay" className="mb-1 flex items-center gap-2 text-lg font-semibold">
        <Banknote className="h-5 w-5 text-brand-blue" aria-hidden /> How to pay the host
      </h2>
      <p className="text-sm">
        {when} Total: <span className="font-semibold">{kes(r.price.totalKes)}</span>.
      </p>
      {!instr ? (
        <p className="mt-2 text-sm text-muted-foreground">Loading the host&apos;s payment details…</p>
      ) : !instr.methods.length ? (
        <p className="mt-2 text-sm">The host has not added payment details. Message the host to agree how to pay.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {instr.methods.map((m) => (
            <li key={m.id} className="rounded-lg border p-3 text-sm">
              <p className="font-semibold">{m.label || METHOD_LABEL[m.type]}</p>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {m.businessNumber ? <><dt className="text-muted-foreground">Paybill</dt><dd className="font-medium">{m.businessNumber}</dd></> : null}
                {m.accountReference ? <><dt className="text-muted-foreground">Account</dt><dd className="font-medium">{m.accountReference}</dd></> : null}
                {m.tillNumber ? <><dt className="text-muted-foreground">Till</dt><dd className="font-medium">{m.tillNumber}</dd></> : null}
                {m.phoneNumber ? <><dt className="text-muted-foreground">Phone</dt><dd className="font-medium">{m.phoneNumber}</dd></> : null}
                {m.accountName ? <><dt className="text-muted-foreground">Name</dt><dd className="font-medium">{m.accountName}</dd></> : null}
                {m.bankName ? <><dt className="text-muted-foreground">Bank</dt><dd className="font-medium">{[m.bankName, m.bankBranch].filter(Boolean).join(', ')}</dd></> : null}
                {m.bankAccountNumber ? <><dt className="text-muted-foreground">Account no.</dt><dd className="font-medium">{m.bankAccountNumber}</dd></> : null}
              </dl>
              {m.instructions ? <p className="mt-1 whitespace-pre-line text-muted-foreground">{m.instructions}</p> : null}
            </li>
          ))}
        </ul>
      )}
      {instr ? (
        <p className="mt-3 flex gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {instr.warning}
        </p>
      ) : null}
    </section>
  );
}

/** W6 (A-55, spec §2): "Pay KES X with M-PESA" — an STK prompt; the booking confirms itself once the payment is verified. */
function PayWithMpesa({ r, onChange }: { r: Reservation; onChange: () => void }) {
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    apiGet<{ user?: { phone?: string | null } }>('/auth/me').then((m) => {
      const p = m.data?.user?.phone;
      if (p) setPhone((cur) => cur || formatKenyanPhone(p));
    });
  }, []);
  const last = r.payNow?.latestPayment ?? null;
  const waiting = last?.status === 'PENDING';
  const failed = last?.status === 'FAILED' || last?.status === 'EXPIRED';
  const valid = normaliseKenyanMsisdn(phone) !== null;
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await apiPost(`/reservations/${r.id}/pay`, { phone: normaliseKenyanMsisdn(phone) ?? phone.trim() }, { headers: { 'Idempotency-Key': newAttemptKey() } });
    setBusy(false);
    if (!res.ok) setErr(res.error || 'The M-PESA prompt could not be sent.');
    onChange();
  };
  return (
    <form onSubmit={start} className={card} aria-labelledby="mpesa" data-testid="pay-with-mpesa">
      <h2 id="mpesa" className="mb-1 flex items-center gap-2 text-lg font-semibold">
        <Banknote className="h-5 w-5 text-brand-blue" aria-hidden /> Pay with M-PESA
      </h2>
      <p className="text-sm">
        Pay <span className="font-semibold">{kes(r.price.totalKes)}</span> to CribSpot. CribSpot holds the money until your stay and pays the host after it. Your booking is confirmed as soon as the payment arrives.
      </p>
      <div aria-live="polite" className="mt-3">
        {waiting ? (
          <p className="rounded-lg bg-sky-50 p-3 text-sm text-sky-950" data-testid="mpesa-waiting">
            Waiting for M-PESA… Check your phone ({last?.phone}) and enter your M-PESA PIN. This page updates by itself.
          </p>
        ) : failed ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950" data-testid="mpesa-failed">
            {last?.failureReason || 'M-PESA did not complete the payment.'} You can try again.
          </p>
        ) : null}
      </div>
      {!waiting ? (
        <>
          <Label htmlFor="mpesa-phone" className="mt-3 block">
            M-PESA number
          </Label>
          <div className="mt-1 flex flex-col gap-2 sm:flex-row">
            <Input id="mpesa-phone" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0712 345 678" aria-invalid={!!err || (phone !== '' && !valid)} aria-describedby="mpesa-phone-h" />
            <Button type="submit" disabled={busy || !valid}>
              {busy ? 'Sending the prompt…' : `${failed ? 'Try again: pay' : 'Pay'} ${kes(r.price.totalKes)} with M-PESA`}
            </Button>
          </div>
          <p id="mpesa-phone-h" className={`mt-1 text-xs ${err ? 'text-red-700' : 'text-muted-foreground'}`} role={err ? 'alert' : undefined}>
            {err || (phone !== '' && !valid ? KENYAN_PHONE_HINT : 'You will get a prompt on this phone. Enter your M-PESA PIN to pay.')}
          </p>
        </>
      ) : null}
    </form>
  );
}

/** W6: the receipt once CribSpot has the money. */
function PaidToCribSpot({ r }: { r: Reservation }) {
  const p = r.payNow?.latestPayment;
  return (
    <section className={`${card} border-emerald-200 bg-emerald-50/60`} aria-labelledby="paid" data-testid="paid-to-cribspot">
      <h2 id="paid" className="text-lg font-semibold">
        Paid to CribSpot — held until your stay
      </h2>
      <dl className="mt-2 space-y-1 text-sm">
        <Row k="Amount" v={kes(r.price.totalKes)} />
        {p?.receipt ? <Row k="M-PESA receipt" v={p.receipt} /> : null}
        {p?.completedAt ? <Row k="Paid on" v={dateTimeLabel(p.completedAt)} /> : null}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">If the booking is cancelled, any refund due under the cancellation policy is paid back to you by CribSpot.</p>
    </section>
  );
}

function PaymentReferenceForm({ r, onDone }: { r: Reservation; onDone: () => void }) {
  const [ref, setRef] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await apiPost(`/reservations/${r.id}/payment-submitted`, { reference: ref.trim() });
    setBusy(false);
    if (res.ok) {
      notify('Payment reference sent. The host will confirm it.');
      onDone();
    } else setErr(res.error || 'The reference was not saved.');
  };
  return (
    <form onSubmit={submit} className={card} aria-labelledby="ref">
      <h2 id="ref" className="text-lg font-semibold">
        I have paid
      </h2>
      <Label htmlFor="payref" className="mt-2 block">
        Payment reference (for example the M-PESA code)
      </Label>
      <div className="mt-1 flex flex-col gap-2 sm:flex-row">
        <Input id="payref" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} maxLength={40} required aria-invalid={!!err} aria-describedby={err ? 'payref-err' : undefined} autoComplete="off" />
        <Button type="submit" disabled={busy || ref.trim().length < 6}>
          {busy ? 'Sending…' : 'Send reference'}
        </Button>
      </div>
      {err ? (
        <p id="payref-err" className="mt-1 text-sm text-red-700" role="alert">
          {err}
        </p>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">6–40 letters or digits. Send it only after paying.</p>
      )}
    </form>
  );
}

function CancellationInfo({ r }: { r: Reservation }) {
  const c = r.cancellation!;
  return (
    <section className={card}>
      <h2 className="mb-1 text-lg font-semibold">Cancellation</h2>
      <dl className="space-y-1 text-sm">
        <Row k="Cancelled" v={dateTimeLabel(c.cancelledAt)} />
        {c.wasPaid !== null ? <Row k="Paid before cancelling" v={c.wasPaid ? 'Yes' : 'No'} /> : null}
        {c.refundEntitledKes !== null ? <Row k="Refund due under the policy" v={kes(c.refundEntitledKes)} /> : null}
        {c.reversalReference ? <Row k="Refund reference" v={c.reversalReference} /> : null}
        {c.refundConfirmedAt ? <Row k="Refund" v={refundedNote(r)} /> : null}
      </dl>
      {r.status === 'CANCELLATION_REFUND_PENDING' && !c.reversalReference ? (
        <p className="mt-2 text-sm text-muted-foreground">Waiting for the host to send the refund and record its reference.</p>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">Refunds are paid by the host, not by CribSpot.</p>
    </section>
  );
}

/** W5b: the refund auto-confirm delay, from the settings. */
function refundAutoText(days: number) {
  return days <= 0 ? 'if you do not answer, a refund is recorded as received straight away.' : `if you do not answer, a refund is recorded as received ${formatDays(days)} after its reference.`;
}

function RefundConfirm({ r, onDone, onMissing }: { r: Reservation; onDone: () => void; onMissing: () => void }) {
  const rules = usePlatformRules();
  const [busy, setBusy] = useState(false);
  const yes = async () => {
    setBusy(true);
    const res = await apiPost(`/reservations/${r.id}/refund-confirmation`, { received: true });
    setBusy(false);
    if (res.ok) {
      notify('Thank you. The refund is recorded as received.');
      onDone();
    } else notify(res.error || 'Not saved.', 'error');
  };
  return (
    <section className={`${card} border-brand-blue`} aria-labelledby="refund-q">
      <h2 id="refund-q" className="text-lg font-semibold">
        Did you receive the refund?
      </h2>
      <p className="mt-1 text-sm">
        {kes(r.cancellation?.refundEntitledKes ?? r.price.totalKes)} was sent back to you · reference <span className="font-semibold">{r.cancellation?.reversalReference}</span>
      </p>
      <p className="mt-1 text-sm text-muted-foreground">If you do not answer, it is recorded as received {rules.bnb.timing.refundAutoConfirmDays <= 0 ? 'straight away' : `${formatDays(rules.bnb.timing.refundAutoConfirmDays)} after the reference was recorded`}.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={yes} disabled={busy}>
          Yes, I received it
        </Button>
        <Button variant="outline" onClick={onMissing} disabled={busy}>
          No, it has not arrived
        </Button>
      </div>
    </section>
  );
}

function CancelDialog({ open, r, onClose, onDone }: { open: boolean; r: Reservation; onClose: () => void; onDone: () => void }) {
  const showsRefund = guestCan(r).cancelWithQuestions;
  // W6: paid through CribSpot — CribSpot knows it was paid and sends the refund itself, so no questions.
  const collected = !!r.payNow?.paid;
  const needsQuestions = showsRefund && !collected;
  const [wasPaid, setWasPaid] = useState<boolean | null>(null);
  const [reversal, setReversal] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<{ refundIfPaidKes: number; totalKes: number } | null>(null);
  useEffect(() => {
    if (!open || !showsRefund) return setQuote(null);
    let live = true;
    apiGet<{ refundIfPaidKes: number; totalKes: number }>(`/reservations/${r.id}/cancellation-quote`).then((q) => live && setQuote(q.ok ? q.data : null));
    return () => {
      live = false;
    };
  }, [open, showsRefund, r.id]);
  useEffect(() => {
    if (open) {
      setWasPaid(null);
      setReversal(null);
      setReason('');
      setText('');
      setErr(null);
    }
  }, [open]);
  const ready = !!reason && (reason !== 'OTHER' || text.trim()) && (!needsQuestions || (wasPaid !== null && (!wasPaid || reversal !== null)));
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const body: Record<string, unknown> = { reasonCode: reason, ...(text.trim() ? { reasonText: text.trim() } : {}) };
    if (needsQuestions) {
      body.wasPaid = wasPaid;
      if (wasPaid) body.guestExpectsReversal = reversal;
    }
    const res = await apiPost(`/reservations/${r.id}/cancel`, body);
    setBusy(false);
    if (res.ok) {
      notify('Booking cancelled.');
      onClose();
      onDone();
    } else setErr(res.error || 'The booking was not cancelled.');
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel this booking?</DialogTitle>
          <DialogDescription>
            {showsRefund ? `Under the ${POLICY_TEXT[r.cancellationPolicy].name.toLowerCase()} policy: ${policySentence(r.policyTerms)}` : 'Nothing has been paid yet, so the dates are simply released.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {showsRefund && quote ? (
            <p className="rounded-lg border bg-secondary/60 p-3 text-sm" role="status" data-testid="cancel-refund">
              {collected ? (
                <>
                  Refund due: <span className="font-semibold">{kes(quote.refundIfPaidKes)}</span> of {kes(quote.totalKes)}. CribSpot sends it to the M-PESA number you paid from, and you confirm it when it arrives.
                </>
              ) : (
                <>
                  Refund due if you have paid: <span className="font-semibold">{kes(quote.refundIfPaidKes)}</span> of {kes(quote.totalKes)}. The host sends it, not CribSpot.
                </>
              )}
            </p>
          ) : null}
          {needsQuestions && (
            <>
              <YesNo legend="Did you pay the host?" value={wasPaid} onChange={setWasPaid} name="paid" />
              {wasPaid && <YesNo legend="Do you expect the host to send money back?" value={reversal} onChange={setReversal} name="rev" />}
            </>
          )}
          <div>
            <Label htmlFor="reason">Reason</Label>
            <select id="reason" className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose a reason</option>
              {GUEST_REASONS.map((g) => (
                <option key={g.code} value={g.code}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
          {reason === 'OTHER' && (
            <div>
              <Label htmlFor="rtext">Tell us more</Label>
              <Textarea id="rtext" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            </div>
          )}
          {err ? (
            <p className="text-sm text-red-700" role="alert">
              {err}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Keep booking
          </Button>
          <Button type="button" variant="destructive" disabled={!ready || busy} onClick={submit}>
            {busy ? 'Cancelling…' : 'Cancel booking'}
          </Button>
        </DialogFooter>
        {!ready && !busy ? <p className="text-right text-xs text-muted-foreground">{needsQuestions && wasPaid === null ? 'Answer the questions and choose a reason to continue.' : 'Choose a reason to continue.'}</p> : null}
      </DialogContent>
    </Dialog>
  );
}



function DisputeDialog({ open, r, onClose, onDone }: { open: boolean; r: Reservation; onClose: () => void; onDone: () => void }) {
  return (
    <StatementDialog
      open={open}
      onClose={onClose}
      title="Report a problem to CribSpot"
      description="A CribSpot admin reviews every dispute and contacts you and the host. CribSpot does not hold or move the money."
      submitLabel="Open dispute"
      send={async (statement, evidence) => {
        const res = await apiPost(`/reservations/${r.id}/disputes`, { statement, ...(evidence ? { evidence } : {}) });
        if (res.ok) {
          notify('Dispute opened. An admin will review it.');
          onDone();
        }
        return { ok: res.ok, error: apiErrorCode(res) === 'CANNOT_DISPUTE' ? 'A dispute cannot be opened for this booking now.' : res.error };
      }}
    />
  );
}

function RefundMissingDialog({ open, r, onClose, onDone }: { open: boolean; r: Reservation; onClose: () => void; onDone: () => void }) {
  return (
    <StatementDialog
      open={open}
      onClose={onClose}
      title="The refund has not arrived"
      description="This opens a dispute, and a CribSpot admin will follow it up with the host."
      submitLabel="Report missing refund"
      send={async (statement, evidence) => {
        const res = await apiPost(`/reservations/${r.id}/refund-confirmation`, { received: false, statement: evidence ? `${statement}\n\nEvidence: ${evidence}` : statement });
        if (res.ok) {
          notify('Reported. An admin will review it.');
          onDone();
        }
        return { ok: res.ok, error: res.error };
      }}
    />
  );
}
