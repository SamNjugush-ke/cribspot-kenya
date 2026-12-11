'use client';
// frontend/src/app/dashboard/lister/reservations/[id]/page.tsx — one reservation for its host (W4-B5, §17.4,
// §17.7). Every host action of the Wave 3 API, offered only in the states that allow it: accept (choosing
// when the guest pays) or decline, confirm a payment or decline it with the reversal reference, record a
// refund reversal, cancel with the paid/reversal questions, mark a no-show, answer "did the guest pay?",
// and open a dispute. The server checks every step again; its message is shown as it is.
import { ReservationCover } from '@/components/reservations/ReservationCover';
import { formatDays, formatHours, usePlatformRules } from '@/lib/platformRules';
import Link from 'next/link';
import { useLiveRefresh } from '@/lib/useLiveRefresh';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, MessageSquare, ShieldAlert } from 'lucide-react';
import Guard from '@/components/auth/Guard';
import { apiGet, apiPost } from '@/lib/api';
import { confirmAction, notify } from '@/lib/feedback';
import { dateLabel, dateTimeLabel, kes, plural } from '@/lib/format';
import { HOST_REASONS, isSettled, PAYMENT_MODE_LABEL, STATUS, statusLine, type PaymentMethodView, type PaymentMode, type Reservation, type ReservationStatus, refundedNote } from '@/lib/reservations';
import { POLICY_TEXT, todayNairobi } from '@/lib/stays';
import { Deadline, StatusBadge } from '@/components/reservations/ReservationBits';
import { StatementDialog, YesNo } from '@/components/reservations/Dialogs';
import { Button } from '@/components/ui/button';
import { KeyValue, SectionCard, SideSticky, Timeline, type TimelineItem } from '@/components/dashboard/blocks';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const card = 'rounded-[18px] border border-[#E8EBF0] bg-white p-4 md:p-5';
const DISPUTABLE: ReservationStatus[] = ['PAYMENT_SUBMITTED', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLATION_REFUND_PENDING', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN'];
const ref = /^[A-Za-z0-9-]{6,40}$/;

export default function HostReservationPage({ params }: { params: { id: string } }) {
  const [r, setR] = useState<Reservation | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading');
  const [methods, setMethods] = useState<PaymentMethodView[] | null>(null);
  const [dialog, setDialog] = useState<null | 'accept' | 'decline' | 'decline-payment' | 'reversal' | 'cancel' | 'dispute'>(null);
  const load = useCallback(async () => {
    const res = await apiGet<Reservation>(`/host/reservations/${encodeURIComponent(params.id)}`);
    if (res.ok && res.data) {
      setR(res.data);
      setState('ok');
    } else setState('missing');
  }, [params.id]);
  useEffect(() => {
    load();
    apiGet<PaymentMethodView[]>('/host/payment-methods').then((m) => setMethods(m.ok && Array.isArray(m.data) ? m.data : []));
  }, [load]);

  useLiveRefresh(load, !!r && !isSettled(r.status));

  const post = async (path: string, body: unknown, done: string) => {
    const res = await apiPost(`/host/reservations/${r!.id}/${path}`, body);
    if (res.ok) {
      notify(done);
      setDialog(null);
      load();
      return null;
    }
    return res.error || 'That did not work.';
  };

  if (state === 'loading') return <div className="h-64 animate-pulse rounded-xl bg-secondary" aria-busy="true" />;
  if (!r)
    return (
      <div className={`${card} text-center`}>
        <p className="font-semibold">Reservation not found</p>
        <Button variant="outline" className="mt-3" asChild>
          <Link href="/dashboard/lister/reservations">Back to reservations</Link>
        </Button>
      </div>
    );

  const today = todayNairobi();
  const lines = Array.isArray(r.price.lines) ? r.price.lines : [];
  const needsOutcome = r.status === 'COMPLETED' && r.paymentMode && r.paymentMode !== 'PAY_NOW' && !r.paymentOutcome;
  const canNoShow = r.status === 'CONFIRMED' && today >= r.checkIn && today < r.checkOut;
  const needsReversal = r.status === 'CANCELLATION_REFUND_PENDING' && !r.cancellation?.reversalReference && !r.payNow;

  const timeline: TimelineItem[] = [
    { when: dateTimeLabel(r.createdAt), text: `Request sent for ${plural(r.nights, 'night')}, ${plural(r.guests, 'guest')}`, tone: 'blue' as const },
    ...(r.payNow?.latestPayment?.status === 'SUCCESS' && r.payNow.latestPayment.completedAt
      ? [{ when: dateTimeLabel(r.payNow.latestPayment.completedAt), text: `Guest paid ${kes(r.payNow.latestPayment.amountKes)} through CribSpot`, tone: 'green' as const }]
      : []),
    ...(r.cancellation
      ? [{ when: dateTimeLabel(r.cancellation.cancelledAt), text: `Cancelled${r.cancellation.by ? ` by ${r.cancellation.by === 'GUEST' ? 'the guest' : r.cancellation.by === 'HOST' ? 'you' : 'CribSpot'}` : ''}`, tone: 'red' as const }]
      : []),
    ...(r.cancellation?.refundConfirmedAt ? [{ when: dateTimeLabel(r.cancellation.refundConfirmedAt), text: refundedNote(r), tone: 'green' as const }] : []),
    { when: `${dateLabel(r.checkIn)}, ${r.checkInTime}`, text: 'Check-in', tone: 'grey' as const },
    { when: `${dateLabel(r.checkOut)}, ${r.checkOutTime}`, text: 'Check-out', tone: 'grey' as const },
    ...(r.payNow?.releaseAt
      ? [{ when: dateLabel(r.payNow.releasedAt ?? r.payNow.releaseAt), text: r.payNow.releasedAt ? 'Earnings available to withdraw' : 'Earnings become available to withdraw', tone: r.payNow.releasedAt ? ('green' as const) : ('grey' as const) }]
      : []),
  ];
  const otherActions =
    r.status === 'PAYMENT_SUBMITTED' || needsReversal || needsOutcome || canNoShow || r.status === 'CONFIRMED' || DISPUTABLE.includes(r.status);

  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <Link href="/dashboard/lister/reservations" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
          <ArrowLeft className="h-4 w-4" aria-hidden /> All reservations
        </Link>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-5">
            <section className={card} aria-labelledby="resv-title">
              <ReservationCover url={r.listing.coverPhotoUrl} className="mb-4 aspect-[21/9] w-full" sizes="(max-width: 1023px) 100vw, 900px" />
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge r={r} className="text-sm" />
                <span className="text-sm text-[#5F6673]">
                  Booking code <span className="font-semibold text-[#1E1E1E]">{r.code}</span> · requested {dateTimeLabel(r.createdAt)}
                </span>
              </div>
              <h1 id="resv-title" className="dash-h1 mt-2">
                {r.listing.title}
              </h1>
              <p className="mt-2">{statusLine(r, 'host')}</p>
              <div className="mt-3 space-y-1">
                <Deadline label="Answer by" at={r.deadlines.hostResponseBy} />
                <Deadline label={r.payNow ? 'The guest pays CribSpot by' : 'The guest pays and sends the reference by'} at={r.deadlines.paymentBy} />
                <Deadline label="Confirm the payment by" at={r.deadlines.hostConfirmationBy} />
              </div>
              {r.status === 'PAYMENT_SUBMITTED' && r.deadlines.hostConfirmationBy && new Date(r.deadlines.hostConfirmationBy) < new Date() ? (
                <p className="mt-2 rounded-lg bg-[#FDECEC] p-2 text-sm text-[#B3261E]">This confirmation is overdue: you are not taking bookings until you confirm or decline it.</p>
              ) : null}
              <KeyValue
                className="mt-4 border-t border-[#E8EBF0] pt-4"
                rows={[
                  ['Check-in', `${dateLabel(r.checkIn)}, from ${r.checkInTime}`],
                  ['Check-out', `${dateLabel(r.checkOut)}, by ${r.checkOutTime}`],
                  ['Nights', String(r.nights)],
                  ['Guests', plural(r.guests, 'guest')],
                  ['Cancellation policy', POLICY_TEXT[r.cancellationPolicy].name],
                  ...(r.paymentMode ? ([['Payment', r.payNow ? 'Pay now, through CribSpot' : PAYMENT_MODE_LABEL[r.paymentMode]]] as [string, string][]) : []),
                  ...(r.paymentReference ? ([["Guest's payment reference", r.paymentReference]] as [string, string][]) : []),
                  ...(r.paymentOutcome
                    ? ([['Payment outcome', { PAID: 'Paid', NOT_PAID: 'Not paid', PAYMENT_UNCONFIRMED_BY_HOST: 'Not answered in time' }[r.paymentOutcome]]] as [string, string][])
                    : []),
                ]}
              />
              {r.guestMessage ? (
                <blockquote className="mt-4 rounded-xl bg-[#F4F6F9] p-3 text-sm">
                  <p className="text-xs font-semibold text-[#5F6673]">Message from the guest</p>
                  {r.guestMessage}
                </blockquote>
              ) : null}
            </section>

            <SectionCard title="Conversation" id="resv-convo">
              <p className="text-sm text-[#5F6673]">Your messages with the guest about this booking are in Messages.</p>
              <Button variant="outline" className="self-start" asChild>
                <Link href={`/dashboard/messages?reservation=${encodeURIComponent(r.id)}`}>
                  <MessageSquare className="mr-2 h-4 w-4" aria-hidden /> Message the guest
                </Link>
              </Button>
            </SectionCard>

            <SectionCard title="History" id="resv-history">
              <Timeline items={timeline} />
            </SectionCard>
          </div>

          <SideSticky>
            {r.status === 'REQUESTED' ? (
              <AnswerPanel reservationId={r.id} methods={methods} onDecline={() => setDialog('decline')} onSubmit={(mode) => post('accept', { paymentMode: mode }, 'Request accepted.')} />
            ) : otherActions ? (
              <section className={card} aria-labelledby="resv-actions">
                <h2 id="resv-actions" className="text-base font-bold text-[#00214F]">
                  What you can do
                </h2>
                <div className="mt-3 flex flex-col gap-2">
                  {r.status === 'PAYMENT_SUBMITTED' && (
                    <>
                      <Button
                        onClick={async () => {
                          if (await confirmAction({ title: 'Confirm you received the payment?', description: `Check that ${kes(r.price.totalKes)} with reference ${r.paymentReference ?? ''} reached your account. The guest then sees the address and check-in details.`, confirmLabel: 'Yes, I received it' })) {
                            const e = await post('confirm-payment', {}, 'Payment confirmed. The stay is confirmed.');
                            if (e) notify(e, 'error');
                          }
                        }}
                      >
                        Confirm payment received
                      </Button>
                      <Button variant="outline" onClick={() => setDialog('decline-payment')}>
                        Decline and refund
                      </Button>
                    </>
                  )}
                  {needsReversal && <Button onClick={() => setDialog('reversal')}>Record the refund</Button>}
                  {needsOutcome && (
                    <>
                      <Button
                        onClick={async () => {
                          const e = await post('payment-outcome', { paid: true }, 'Recorded: the guest paid.');
                          if (e) notify(e, 'error');
                        }}
                      >
                        The guest paid
                      </Button>
                      <Button
                        variant="outline"
                        onClick={async () => {
                          if (!(await confirmAction({ title: 'Record that the guest did not pay?', description: 'You can then open a dispute so CribSpot can follow it up.', confirmLabel: 'Not paid', destructive: true }))) return;
                          const e = await post('payment-outcome', { paid: false }, 'Recorded: not paid.');
                          if (e) notify(e, 'error');
                        }}
                      >
                        The guest did not pay
                      </Button>
                    </>
                  )}
                  {canNoShow && (
                    <Button
                      variant="outline"
                      onClick={async () => {
                        if (!(await confirmAction({ title: 'Mark the guest as a no-show?', description: 'Use this only if the guest did not arrive. The dates stay booked.', confirmLabel: 'Mark no-show', destructive: true }))) return;
                        const e = await post('no-show', {}, 'Recorded as a no-show.');
                        if (e) notify(e, 'error');
                      }}
                    >
                      Guest did not arrive
                    </Button>
                  )}
                  {r.status === 'CONFIRMED' && (
                    <Button variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={() => setDialog('cancel')}>
                      Cancel booking
                    </Button>
                  )}
                  {DISPUTABLE.includes(r.status) && (
                    <Button variant="ghost" onClick={() => setDialog('dispute')}>
                      <ShieldAlert className="mr-2 h-4 w-4" aria-hidden /> Report a problem
                    </Button>
                  )}
                </div>
              </section>
            ) : null}

            <section className={card} aria-labelledby="resv-price">
              <h2 id="resv-price" className="text-base font-bold text-[#00214F]">
                Price
              </h2>
              <dl className="mt-3 space-y-1.5 text-sm">
                <Row k={`${kes(r.price.nightlyPriceKes)} × ${plural(r.nights, 'night')}`} v={kes(r.price.subtotalKes)} />
                {lines.map((l) => (
                  <Row key={`${l.kind}-${l.label}`} k={l.label} v={`${l.kind === 'DISCOUNT' ? '− ' : ''}${kes(l.amountKes)}`} />
                ))}
                <div className="flex justify-between border-t border-[#E8EBF0] pt-2 text-base font-semibold">
                  <dt>{r.payNow ? 'Guest pays CribSpot' : 'Total the guest pays you'}</dt>
                  <dd>{kes(r.price.totalKes)}</dd>
                </div>
              </dl>
              {r.payNow ? (
                <dl className="mt-3 space-y-1.5 border-t border-[#E8EBF0] pt-3 text-sm">
                  <Row k="CribSpot fee" v={kes(r.payNow.feeKes ?? 0)} />
                  <div className="flex justify-between font-semibold">
                    <dt>You receive</dt>
                    <dd className="text-[#004AAD]">{kes(r.payNow.hostNetKes ?? 0)}</dd>
                  </div>
                  {r.payNow.releaseAt ? <Row k={r.payNow.releasedAt ? 'Available to withdraw since' : 'Available to withdraw from'} v={dateLabel(r.payNow.releasedAt ?? r.payNow.releaseAt)} /> : null}
                  <Row k="Status" v={r.payNow.paid ? 'Paid through CribSpot' : 'Not paid yet'} />
                </dl>
              ) : null}
              {r.cancellation ? (
                <dl className="mt-3 space-y-1.5 border-t border-[#E8EBF0] pt-3 text-sm">
                  <Row k="Cancelled" v={`${dateTimeLabel(r.cancellation.cancelledAt)}${r.cancellation.by ? ` by ${r.cancellation.by === 'GUEST' ? 'the guest' : r.cancellation.by === 'HOST' ? 'you' : 'CribSpot'}` : ''}`} />
                  {r.cancellation.refundEntitledKes !== null ? <Row k="Refund due to the guest" v={kes(r.cancellation.refundEntitledKes)} /> : null}
                  {r.cancellation.reversalReference ? <Row k="Refund reference" v={r.cancellation.reversalReference} /> : null}
                  {r.cancellation.refundConfirmedAt ? <Row k="Refund" v={refundedNote(r)} /> : null}
                </dl>
              ) : null}
            </section>
          </SideSticky>
        </div>
      </div>

      <TextDialog open={dialog === 'decline'} title="Decline this request?" description="The dates become free again. A short note helps the guest (optional)." label="Note to the guest (optional)" submit="Decline request" destructive optional onClose={() => setDialog(null)} onSubmit={(v) => post('decline', v ? { reason: v } : {}, 'Request declined.')} />
      <TextDialog open={dialog === 'decline-payment'} title="Decline the payment" description="Use this when the money did not arrive as expected and you are sending back what you received. Enter the reference of the reversal you sent; the booking is cancelled and the dates are freed." label="Reversal reference" submit="Decline payment" destructive reference onClose={() => setDialog(null)} onSubmit={(v) => post('decline-payment', { reversalReference: v }, 'Payment declined; refund recorded.')} />
      <TextDialog open={dialog === 'reversal'} title="Record the refund" description={`Send the guest ${kes(r.cancellation?.refundEntitledKes ?? 0)}, then enter the reference of that transfer. The guest confirms when they receive it.`} label="Reversal reference" submit="Record refund" reference onClose={() => setDialog(null)} onSubmit={(v) => post('record-reversal', { reversalReference: v }, 'Refund recorded.')} />
      <HostCancelDialog open={dialog === 'cancel'} r={r} onClose={() => setDialog(null)} onSubmit={(body) => post('cancel', body, 'Booking cancelled.')} />
      <StatementDialog
        open={dialog === 'dispute'}
        onClose={() => setDialog(null)}
        title="Report a problem to CribSpot"
        description="A CribSpot admin reviews every dispute and contacts you and the guest."
        submitLabel="Open dispute"
        send={async (statement, evidence) => {
          const e = await post('disputes', { statement, ...(evidence ? { evidence } : {}) }, 'Dispute opened.');
          return { ok: !e, error: e ?? undefined };
        }}
      />
    </Guard>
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

type PayNowQuote = { totalKes: number; feeKes: number; hostNetKes: number; feeDescription: string; releaseAt: string; paymentHours: number };
/**
 * The HostReservation answer panel: the host's three payment-timing choices inline, the pay-now fee and net from
 * the API (GET /host/reservations/{id}/pay-now-quote, fixed at acceptance), the answer window from settings.
 */
function AnswerPanel({ reservationId, methods, onDecline, onSubmit }: { reservationId: string; methods: PaymentMethodView[] | null; onDecline: () => void; onSubmit: (m: PaymentMode) => Promise<string | null> }) {
  const [mode, setMode] = useState<PaymentMode>('PAY_NOW');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<PayNowQuote | null>(null);
  const active = (methods ?? []).filter((m) => m.isActive);
  const t = usePlatformRules().bnb.timing;
  // W6 (A-55): pay now goes to CribSpot; the fee and the host's net are fixed when the host accepts.
  useEffect(() => {
    apiGet<PayNowQuote>(`/host/reservations/${reservationId}/pay-now-quote`).then((q) => setQuote(q.ok ? q.data : null));
  }, [reservationId]);
  const hint: Record<PaymentMode, string> = {
    PAY_NOW: `The guest pays CribSpot by M-PESA within ${formatHours(t.paymentHours)}; the booking confirms itself when the payment arrives. CribSpot holds the money and pays you after the stay starts.`,
    PAY_ON_ARRIVAL: 'The booking is confirmed now; the guest pays you when they arrive.',
    PAY_AT_CHECKOUT: 'The booking is confirmed now; the guest pays you when they leave.',
  };
  return (
    <section className="rounded-[18px] border border-[#CFE0F7] bg-white p-4 md:p-5" aria-labelledby="answer-title">
      <h2 id="answer-title" className="text-base font-bold text-[#00214F]">
        Answer this request
      </h2>
      <p className="mt-1 text-sm text-[#5F6673]">Choose when the guest pays. With pay on arrival or at check-out, your active payment details are shared with this guest only.</p>
      <fieldset className="mt-3 space-y-2">
        <legend className="text-sm font-semibold">When does the guest pay?</legend>
        {(Object.keys(PAYMENT_MODE_LABEL) as PaymentMode[]).map((m) => (
          <label key={m} className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${mode === m ? 'border-[#004AAD] bg-[#EAF3FE]' : 'border-[#E8EBF0]'}`}>
            <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} className="mt-1 h-4 w-4 accent-[#004AAD]" />
            <span>
              <span className="block font-semibold">{PAYMENT_MODE_LABEL[m]}</span>
              <span className="text-sm text-[#5F6673]">{hint[m]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === 'PAY_NOW' && quote ? (
        <p className="mt-3 rounded-xl bg-[#F4F6F9] p-3 text-sm" data-testid="pay-now-split">
          Guest pays <strong>{kes(quote.totalKes)}</strong> to CribSpot · CribSpot fee <strong>{kes(quote.feeKes)}</strong> ({quote.feeDescription}) · You receive <strong>{kes(quote.hostNetKes)}</strong>, available to withdraw from {dateLabel(quote.releaseAt)}.
        </p>
      ) : null}
      {mode !== 'PAY_NOW' && methods && !active.length ? (
        <p className="mt-3 rounded-xl bg-[#FFF3D6] p-2 text-sm text-[#8A5A00]">
          You have no active payment methods, so the guest will not see how to pay you.{' '}
          <Link href="/dashboard/lister/payment-methods" className="font-medium underline">
            Add one first
          </Link>
          .
        </p>
      ) : null}
      {err ? (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {err}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDecline}>
          Decline
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr(await onSubmit(mode));
            setBusy(false);
          }}
        >
          {busy ? 'Accepting…' : 'Accept request'}
        </Button>
      </div>
    </section>
  );
}

function TextDialog(p: { open: boolean; title: string; description: string; label: string; submit: string; destructive?: boolean; optional?: boolean; reference?: boolean; onClose: () => void; onSubmit: (v: string) => Promise<string | null> }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (p.open) {
      setV('');
      setErr(null);
    }
  }, [p.open]);
  const valid = p.optional || (p.reference ? ref.test(v.trim()) : v.trim().length > 0);
  return (
    <Dialog open={p.open} onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{p.title}</DialogTitle>
          <DialogDescription>{p.description}</DialogDescription>
        </DialogHeader>
        <div>
          <Label htmlFor="td">{p.label}</Label>
          {p.reference ? (
            <Input id="td" value={v} maxLength={40} onChange={(e) => setV(e.target.value.toUpperCase())} autoComplete="off" />
          ) : (
            <Textarea id="td" value={v} maxLength={500} onChange={(e) => setV(e.target.value)} />
          )}
          {p.reference ? <p className="mt-1 text-xs text-muted-foreground">6–40 letters or digits, for example the M-PESA code.</p> : null}
        </div>
        {err ? (
          <p className="text-sm text-red-700" role="alert">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={p.onClose}>
            Cancel
          </Button>
          <Button
            variant={p.destructive ? 'destructive' : 'default'}
            disabled={!valid || busy}
            onClick={async () => {
              setBusy(true);
              setErr(await p.onSubmit(v.trim()));
              setBusy(false);
            }}
          >
            {busy ? 'Saving…' : p.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HostCancelDialog({ open, r, onClose, onSubmit }: { open: boolean; r: Reservation; onClose: () => void; onSubmit: (body: Record<string, unknown>) => Promise<string | null> }) {
  const [wasPaid, setWasPaid] = useState<boolean | null>(r.paymentMode === 'PAY_NOW' ? true : null);
  const [reversal, setReversal] = useState<boolean | null>(null);
  const [revRef, setRevRef] = useState('');
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setWasPaid(r.paymentMode === 'PAY_NOW' ? true : null);
      setReversal(null);
      setRevRef('');
      setReason('');
      setText('');
      setErr(null);
    }
  }, [open, r.paymentMode]);
  // W6: paid through CribSpot — CribSpot refunds the guest in full from the payment it holds; no questions.
  const collected = !!r.payNow?.paid;
  const ready = !!reason && (reason !== 'OTHER' || text.trim()) && (collected || (wasPaid !== null && (!wasPaid || (reversal !== null && (!reversal || ref.test(revRef.trim()))))));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Cancel this confirmed booking?</DialogTitle>
          <DialogDescription>When you cancel, the guest is owed a full refund of anything they paid. Cancellations are counted and may lead to a review of your hosting.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {collected ? (
            <p className="rounded-lg border bg-secondary/60 p-3 text-sm" role="status">
              The guest paid {kes(r.price.totalKes)} through CribSpot. CribSpot refunds all of it to the guest; nothing is paid out to you for this booking.
            </p>
          ) : (
            <>
              <YesNo legend="Has the guest paid you?" value={wasPaid} onChange={setWasPaid} name="hpaid" />
              {wasPaid && <YesNo legend="Is the guest expecting money back?" value={reversal} onChange={setReversal} name="hrev" />}
            </>
          )}
          {!collected && wasPaid && reversal && (
            <div>
              <Label htmlFor="hc-ref">Reference of the refund you sent ({kes(r.price.totalKes)})</Label>
              <Input id="hc-ref" value={revRef} maxLength={40} onChange={(e) => setRevRef(e.target.value.toUpperCase())} autoComplete="off" />
            </div>
          )}
          <div>
            <Label htmlFor="hc-reason">Reason</Label>
            <select id="hc-reason" className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose a reason</option>
              {HOST_REASONS.map((h) => (
                <option key={h.code} value={h.code}>
                  {h.label}
                </option>
              ))}
            </select>
          </div>
          {reason === 'OTHER' && (
            <div>
              <Label htmlFor="hc-text">Tell us more</Label>
              <Textarea id="hc-text" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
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
          <Button
            variant="destructive"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              const body: Record<string, unknown> = { ...(collected ? {} : { wasPaid }), reasonCode: reason, ...(text.trim() ? { reasonText: text.trim() } : {}) };
              if (!collected && wasPaid) {
                body.guestExpectsReversal = reversal;
                if (reversal) body.reversalReference = revRef.trim();
              }
              setErr(await onSubmit(body));
              setBusy(false);
            }}
          >
            {busy ? 'Cancelling…' : 'Cancel booking'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
