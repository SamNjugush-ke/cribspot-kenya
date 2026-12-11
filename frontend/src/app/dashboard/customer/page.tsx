'use client';
// frontend/src/app/dashboard/customer/page.tsx — customer overview (W4-B4; rebuilt to the approved design in W7e,
// A-65, board DashCustomer): greeting, the next confirmed trip, booking requests in progress, messages, rental
// enquiries, notifications and the saved count. Rental enquiries (conversations about a rental) and reservations
// (BnB bookings) stay separate. Data: GET /reservations/mine, /messages/threads, /favorites/me, /notifications/mine.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import Guard from '@/components/auth/Guard';
import { apiGet } from '@/lib/api';
import { dateLabel, dateTimeLabel, plural } from '@/lib/format';
import { ACTIVE, type Reservation } from '@/lib/reservations';
import { todayNairobi } from '@/lib/stays';
import { RefundPrompts } from '@/components/reservations/RefundPrompt';
import { Deadline } from '@/components/reservations/ReservationBits';
import { Button } from '@/components/ui/button';
import { useSessionUser } from '@/lib/session';
import { EmptyState, PageHeader, SectionCard, SectionSkeleton, StatTile } from '@/components/dashboard/blocks';
import { ReservationPill, paymentLine } from '@/components/dashboard/ReservationPill';

type Thread = { id: string; subject: string | null; propertyId: string | null; reservationId: string | null; updatedAt: string; unread: number; messages?: { content: string }[] };
type Note = { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Africa/Nairobi' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function CustomerHome() {
  const user = useSessionUser();
  const [trips, setTrips] = useState<Reservation[] | null>(null);
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [alertsOn, setAlertsOn] = useState<number | null>(null);

  const loadTrips = useCallback(() => {
    apiGet<Reservation[]>('/reservations/mine').then((r) => setTrips(r.ok && Array.isArray(r.data) ? r.data : []));
  }, []);
  useEffect(() => {
    loadTrips();
    apiGet<Thread[]>('/messages/threads', { params: { type: 'DIRECT' } }).then((r) => setThreads(r.ok && Array.isArray(r.data) ? r.data : []));
    apiGet<{ pagination: { total: number } }>('/favorites/me', { params: { perPage: 1 } }).then((r) => setSaved(r.ok ? r.data?.pagination.total ?? 0 : 0));
    apiGet<{ items: Note[] }>('/notifications/mine', { params: { includeRead: 'true' } }).then((r) => setNotes(r.ok ? (r.data?.items ?? []).slice(0, 5) : []));
    apiGet<{ items: { status: string }[] }>('/alerts/mine', { params: { perPage: 50 } }).then((r) => setAlertsOn(r.ok ? (r.data?.items ?? []).filter((a) => a.status === 'ON').length : 0));
  }, [loadTrips]);

  const today = todayNairobi();
  const inProgress = (trips ?? []).filter((t) => ACTIVE.includes(t.status));
  const upcoming = (trips ?? []).filter((t) => t.status === 'CONFIRMED' && t.checkOut > today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const next = upcoming[0];
  const enquiries = (threads ?? []).filter((t) => t.propertyId).slice(0, 5);
  const recent = (threads ?? []).slice(0, 3);
  const unread = (threads ?? []).reduce((s, t) => s + (t.unread || 0), 0);
  const firstName = (user?.name || '').split(' ')[0];
  const summary = trips
    ? [upcoming.length ? plural(upcoming.length, 'trip') + ' coming up' : null, inProgress.length ? plural(inProgress.length, 'request') + ' in progress' : null].filter(Boolean).join(' and ') || 'No trips or requests at the moment.'
    : 'Loading your trips…';
  const directions = next?.privateDetails?.exactLat != null && next.privateDetails.exactLng != null ? `https://www.google.com/maps/dir/?api=1&destination=${next.privateDetails.exactLat},${next.privateDetails.exactLng}` : null;

  return (
    <Guard allowed={['RENTER']}>
      <PageHeader
        title={firstName ? `${greeting()}, ${firstName}` : 'Your overview'}
        description={summary.endsWith('.') ? summary : `${summary}.`}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/rentals">Find a rental</Link>
            </Button>
            <Button asChild>
              <Link href="/stays">Find a stay</Link>
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-5">
        {trips ? <RefundPrompts trips={trips} onDone={loadTrips} /> : null}

        {next ? (
          <section aria-label="Next trip" className="flex flex-col gap-4 rounded-[18px] border border-[#E8EBF0] bg-white p-5">
            <div className="flex flex-wrap items-center gap-2">
              <ReservationPill r={next} />
              <span className="text-sm text-[#5F6673]">Booking {next.code}</span>
            </div>
            <h2 className="dash-display text-2xl">{next.listing.title}</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                <div className="text-xs font-semibold text-[#5F6673]">Check-in</div>
                <div className="font-bold">
                  {dateLabel(next.checkIn)}, {next.checkInTime}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                <div className="text-xs font-semibold text-[#5F6673]">Check-out</div>
                <div className="font-bold">
                  {dateLabel(next.checkOut)}, {next.checkOutTime}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                <div className="text-xs font-semibold text-[#5F6673]">Payment</div>
                <div className="font-bold text-[#004AAD]">{paymentLine(next)}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link href={`/dashboard/trips/${next.id}`}>View trip</Link>
              </Button>
              {directions ? (
                <Button variant="outline" asChild>
                  <a href={directions} target="_blank" rel="noopener noreferrer">
                    Directions
                  </a>
                </Button>
              ) : null}
              <Button variant="outline" asChild>
                <Link href={`/dashboard/messages?reservation=${next.id}`}>Message host</Link>
              </Button>
            </div>
          </section>
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.3fr_1fr]">
          <SectionCard title="Requests in progress" href="/dashboard/trips" linkLabel="All trips" id="cust-req">
            {!trips ? (
              <SectionSkeleton lines={2} />
            ) : inProgress.length ? (
              <ul className="flex flex-col">
                {inProgress.slice(0, 4).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 border-t border-[#F0F2F5] py-3 first:border-t-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/dashboard/trips/${r.id}`} className="dash-focus rounded font-bold hover:text-[#004AAD]">
                        {r.listing.title}
                      </Link>
                      <p className="text-sm text-[#5F6673]">
                        {dateLabel(r.checkIn)} to {dateLabel(r.checkOut)}, {plural(r.nights, 'night')}, {paymentLine(r)}
                      </p>
                      <Deadline label="Host answers by" at={r.deadlines.hostResponseBy} />
                      <Deadline label="Pay by" at={r.deadlines.paymentBy} />
                    </div>
                    <ReservationPill r={r} />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No requests waiting" text="Find a stay and send a request: the host answers within the time shown on the stay." action={<Button size="sm" variant="outline" asChild><Link href="/stays">Find a stay</Link></Button>} />
            )}
          </SectionCard>

          <SectionCard title="Messages" href="/dashboard/messages" linkLabel="Open inbox" id="cust-msg">
            {!threads ? (
              <SectionSkeleton lines={2} />
            ) : recent.length ? (
              <ul className="flex flex-col">
                {recent.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 border-t border-[#F0F2F5] py-2.5 first:border-t-0">
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm">{t.subject || 'Conversation'}</strong>
                      <span className="block truncate text-sm text-[#5F6673]">{t.messages?.[0]?.content ?? ''}</span>
                    </span>
                    {t.unread ? <span className="rounded-full bg-[#EAF3FE] px-2 py-px text-xs font-bold text-[#004AAD]">{t.unread} new</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#5F6673]">No messages yet.</p>
            )}
          </SectionCard>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Saved" value={saved ?? '…'} href="/dashboard/customer/saved" />
          <StatTile label="Unread messages" value={threads ? unread : '…'} href="/dashboard/messages" />
          <StatTile label="Upcoming stays" value={trips ? upcoming.length : '…'} href="/dashboard/trips" />
          <StatTile label="Alerts on" value={alertsOn ?? '…'} hint="New rentals for your search, by email" href="/dashboard/customer/alerts" />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="Rental enquiries" href="/dashboard/messages" linkLabel="All messages" id="cust-enq">
            {!threads ? (
              <SectionSkeleton lines={2} />
            ) : enquiries.length ? (
              <ul className="flex flex-col">
                {enquiries.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 border-t border-[#F0F2F5] py-2 first:border-t-0">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{t.subject || 'Rental enquiry'}</p>
                      <p className="truncate text-sm text-[#5F6673]">{t.messages?.[0]?.content ?? ''}</p>
                    </div>
                    {t.unread ? <span className="shrink-0 rounded-full bg-[#EAF3FE] px-2 py-px text-xs font-bold text-[#004AAD]">{t.unread} new</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No rental enquiries yet" text="Message a lister from any rental page." action={<Button size="sm" variant="outline" asChild><Link href="/rentals">Find a rental</Link></Button>} />
            )}
          </SectionCard>

          <SectionCard title="Notifications" href="/dashboard/notifications" linkLabel="All notifications" id="cust-notes">
            {!notes ? (
              <SectionSkeleton lines={2} />
            ) : notes.length ? (
              <ul className="flex flex-col">
                {notes.map((n) => (
                  <li key={n.id} className="border-t border-[#F0F2F5] py-2 first:border-t-0">
                    <p className={`break-words ${n.readAt ? 'font-medium' : 'font-bold'}`}>
                      {n.link ? (
                        <Link href={n.link} className="dash-focus rounded hover:text-[#004AAD]">
                          {n.title}
                        </Link>
                      ) : (
                        n.title
                      )}
                    </p>
                    <p className="break-words text-sm text-[#5F6673]">{n.body}</p>
                    <p className="text-xs text-[#5F6673]">{dateTimeLabel(n.createdAt)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#5F6673]">Nothing new.</p>
            )}
          </SectionCard>
        </div>
      </div>
    </Guard>
  );
}
