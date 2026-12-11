'use client';
// frontend/src/app/dashboard/super/bnb/reservations/[id]/page.tsx — one reservation for admins (W4-B6):
// the full record with its history and disputes, the host's payment details on request (each reveal is
// recorded), and cancellation by CribSpot with a reason (dates freed, open disputes closed).
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import RequirePermission, { hasPermission } from '@/components/super/RequirePermission';
import { usePermissions } from '@/components/super/PermissionsProvider';
import { AdminReasonDialog } from '@/components/super/AdminReasonDialog';
import { apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { dateLabel, dateTimeLabel, kes, plural } from '@/lib/format';
import { METHOD_LABEL, PAYMENT_MODE_LABEL, STATUS, statusLine, type Instructions, type Reservation } from '@/lib/reservations';
import { ArrowLeft } from 'lucide-react';
import { EmptyState, KeyValue, SectionCard, SectionSkeleton, SideSticky, StatusPill, Timeline } from '@/components/dashboard/blocks';
import { ReservationPill } from '@/components/dashboard/ReservationPill';
import { ReservationCover } from '@/components/reservations/ReservationCover';
import { Button } from '@/components/ui/button';

type Event = { id: string; type: string; fromStatus: string | null; toStatus: string | null; actorType: string; reason: string | null; createdAt: string };
type Dispute = { id: string; openedBy: string; statement: string; evidence: string | null; status: string; decisionNote: string | null; createdAt: string; decidedAt: string | null };
type Full = Reservation & { events: Event[]; disputes: Dispute[] };
const card = 'rounded-[18px] border border-[#E8EBF0] bg-white p-4 md:p-5';
const TERMINAL = ['COMPLETED', 'DECLINED', 'EXPIRED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN', 'NO_SHOW', 'REFUNDED'];
const label = (s: string | null) => (s && s in STATUS ? STATUS[s as keyof typeof STATUS].label : s ?? '—');
const sentence = (t: string) => {
  const w = t.replace(/_/g, ' ').toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

export default function AdminReservationPage({ params }: { params: { id: string } }) {
  const { permissions, role } = usePermissions();
  const canCancel = role === 'SUPER_ADMIN' || hasPermission(permissions, 'RESOLVE_RESERVATION_DISPUTES');
  const [r, setR] = useState<Full | null>(null);
  const [missing, setMissing] = useState(false);
  const [instr, setInstr] = useState<Instructions | null>(null);
  const [cancel, setCancel] = useState(false);
  const load = useCallback(() => {
    apiGet<Full>(`/admin/reservations/${encodeURIComponent(params.id)}`).then((x) => (x.ok && x.data ? setR(x.data) : setMissing(true)));
  }, [params.id]);
  useEffect(load, [load]);

  return (
    <RequirePermission anyOf={['VIEW_ALL_RESERVATIONS']}>
      {missing ? (
        <EmptyState title="Reservation not found" action={<Link href="/dashboard/super/bnb/reservations" className="text-[#004AAD] underline">All reservations</Link>} />
      ) : !r ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <SectionSkeleton />
          <SectionSkeleton />
        </div>
      ) : (
        <div className="space-y-5">
          <Link href="/dashboard/super/bnb/reservations" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
            <ArrowLeft className="h-4 w-4" aria-hidden /> All reservations
          </Link>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-5">
              <section className={card} aria-labelledby="adm-resv-title">
                <ReservationCover url={r.listing.coverPhotoUrl} className="mb-4 aspect-[21/9] w-full" sizes="(max-width: 1023px) 100vw, 900px" />
                <div className="flex flex-wrap items-center gap-2">
                  <ReservationPill r={r} />
                  <span className="text-sm text-[#5F6673]">requested {dateTimeLabel(r.createdAt)}</span>
                </div>
                <h1 id="adm-resv-title" className="dash-h1 mt-2">
                  {r.code}
                </h1>
                <p className="text-sm text-[#5F6673]">{r.listing.title}</p>
                <p className="mt-2 text-sm">{statusLine(r, 'admin')}</p>
                <KeyValue
                  className="mt-4 border-t border-[#E8EBF0] pt-4"
                  rows={[
                    ['Dates', `${dateLabel(r.checkIn)} – ${dateLabel(r.checkOut)} · ${plural(r.nights, 'night')}`],
                    ['Guests', String(r.guests)],
                    ['Payment', r.paymentMode ? PAYMENT_MODE_LABEL[r.paymentMode] : '—'],
                    ["Guest's reference", r.paymentReference ?? '—'],
                    ...(r.cancellation?.reversalReference
                      ? ([['Refund reference', `${r.cancellation.reversalReference}${r.cancellation.refundEntitledKes !== null ? ` · ${kes(r.cancellation.refundEntitledKes)}` : ''}`]] as [string, string][])
                      : []),
                  ]}
                />
              </section>

              <SectionCard title="History" id="ev">
                <Timeline
                  items={r.events.map((e) => ({
                    when: `${dateTimeLabel(e.createdAt)} · by ${e.actorType.toLowerCase()}`,
                    text: (
                      <>
                        {sentence(e.type)}
                        {e.toStatus ? ` → ${label(e.toStatus)}` : ''}
                        {e.reason ? <span className="block text-xs text-[#5F6673]">{e.reason}</span> : null}
                      </>
                    ),
                    tone: e.toStatus?.startsWith('CANCELLED') || e.toStatus === 'DISPUTED' ? ('red' as const) : e.toStatus === 'CONFIRMED' || e.toStatus === 'COMPLETED' ? ('green' as const) : ('blue' as const),
                  }))}
                />
              </SectionCard>

              <SectionCard title="Disputes" id="dp">
                {r.disputes.length ? (
                  <ul className="space-y-3 text-sm">
                    {r.disputes.map((d) => (
                      <li key={d.id} className="rounded-xl border border-[#E8EBF0] p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill tone={d.status === 'OPEN' ? 'amber' : 'grey'}>{d.status === 'OPEN' ? 'Open' : 'Decided'}</StatusPill>
                          <span className="text-[#5F6673]">
                            opened by the {d.openedBy.toLowerCase()} · {dateTimeLabel(d.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-line">{d.statement}</p>
                        {d.evidence ? <p className="mt-1 whitespace-pre-line text-[#5F6673]">Evidence: {d.evidence}</p> : null}
                        {d.decisionNote ? <p className="mt-1">Decision: {d.decisionNote}</p> : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[#5F6673]">No disputes.</p>
                )}
                {r.disputes.some((d) => d.status === 'OPEN') ? (
                  <Button className="self-start" variant="outline" asChild>
                    <Link href="/dashboard/super/bnb/disputes">Decide in the disputes queue</Link>
                  </Button>
                ) : null}
              </SectionCard>
            </div>

            <SideSticky>
              <SectionCard title="Actions" id="adm-actions">
                {!instr ? (
                  <Button
                    variant="outline"
                    onClick={async () => {
                      const x = await apiGet<Instructions>(`/reservations/${r.id}/payment-instructions`);
                      if (x.ok && x.data) setInstr(x.data);
                      else notify(x.error || 'Not available.', 'error');
                    }}
                  >
                    Show the host&apos;s payment details
                  </Button>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {instr.methods.length ? (
                      instr.methods.map((m) => (
                        <li key={m.id}>
                          <strong>{m.label || METHOD_LABEL[m.type]}:</strong> {[m.businessNumber, m.accountReference, m.tillNumber, m.phoneNumber, m.accountName, m.bankName, m.bankAccountNumber].filter(Boolean).join(' · ')}
                        </li>
                      ))
                    ) : (
                      <li>No payment details were shared on this booking.</li>
                    )}
                  </ul>
                )}
                {canCancel && !TERMINAL.includes(r.status) && (
                  <Button variant="outline" className="border-red-300 text-red-700" onClick={() => setCancel(true)}>
                    Cancel by CribSpot
                  </Button>
                )}
              </SectionCard>
              <SectionCard title="Price" id="adm-price">
                <KeyValue
                  rows={[
                    [`${kes(r.price.nightlyPriceKes)} × ${plural(r.nights, 'night')}`, kes(r.price.subtotalKes)],
                    ...((r.price.lines ?? []).map((l) => [l.label, `${l.kind === 'DISCOUNT' ? '− ' : ''}${kes(l.amountKes)}`]) as [string, string][]),
                    ['Total', kes(r.price.totalKes)],
                    ...(r.payNow
                      ? ([
                          ['CribSpot fee', kes(r.payNow.feeKes ?? 0)],
                          ['Host receives', kes(r.payNow.hostNetKes ?? 0)],
                          ['Paid through CribSpot', r.payNow.paid ? 'Yes' : 'Not yet'],
                        ] as [string, string][])
                      : []),
                  ]}
                />
              </SectionCard>
            </SideSticky>
          </div>
          <AdminReasonDialog
            open={cancel}
            title="Cancel this booking as CribSpot?"
            description="The dates are freed, open disputes are closed with this reason, and both the guest and the host are told. If the guest had paid, record the refund: the booking ends Refunded once the guest confirms it."
            refundTotalKes={r.price.totalKes}
            refundCollected={!!r.payNow?.paid}
            submit="Cancel booking"
            destructive
            onClose={() => setCancel(false)}
            onSubmit={async (reason, _until, extra) => {
              const x = await apiPost(`/admin/reservations/${r.id}/cancel`, { reason, ...extra });
              if (x.ok) {
                notify('Booking cancelled.');
                setCancel(false);
                load();
                return null;
              }
              return x.error || 'Not cancelled.';
            }}
          />
        </div>
      )}
    </RequirePermission>
  );
}
