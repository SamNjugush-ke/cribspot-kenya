'use client';
// frontend/src/app/stays/[slug]/page.tsx — BnB stay details and booking request (W4-B3, spec §6.5). Everything
// comes from the Wave 3 API: the stay (public view, approximate point only), its blocked dates, the server's
// quote (nightly × nights + fees − discounts = total) and the request itself (POST /reservations with a fresh
// Idempotency-Key per attempt). CribSpot never takes the accommodation payment (A-6): the host's payment
// details appear on the trip page only once the host accepts.

import { StayHeart } from '@/components/stays/StayHeart';
import { formatHours, usePlatformRules, within } from '@/lib/platformRules';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bath, BedDouble, CalendarX, Clock, MapPin, ShieldCheck, Users } from 'lucide-react';
import { apiErrorCode, apiGet, apiPost } from '@/lib/api';
import { dateLabel, kes, perNight, plural } from '@/lib/format';
import { loginTo, ROUTES, settingsFor } from '@/lib/routes';
import { useSessionUser } from '@/lib/session';
import { POLICY_TEXT, STAY_TYPE_LABEL, type PublicStay } from '@/lib/stays';
import { AvailabilityCalendar } from '@/components/stays/AvailabilityCalendar';
import { StayMap } from '@/components/stays/StayMap';
import { PhoneReveal } from '@/components/contact/PhoneReveal';
import { revealStayHostPhone } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { track } from '@/lib/track';

type Quote = {
  nights: number;
  nightlyPriceKes: number;
  subtotalKes: number;
  fees: { label: string; amountKes: number }[];
  discounts: { label: string; amountKes: number }[];
  totalKes: number;
  available: boolean;
  problems: string[];
};

function newKey() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export default function StayDetailPage({ params }: { params: { slug: string } }) {
  // W7-5 (T-124): a stay view (consent-gated in track()).
  useEffect(() => track('listing_viewed', 'BNB', params.slug), [params.slug]);
  const rules = usePlatformRules();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const user = useSessionUser();
  const [stay, setStay] = useState<PublicStay | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');
  const [blocked, setBlocked] = useState<{ start: string; end: string }[]>([]);
  const [checkIn, setCheckIn] = useState(sp.get('checkIn') ?? '');
  const [checkOut, setCheckOut] = useState(sp.get('checkOut') ?? '');
  const [guests, setGuests] = useState(Math.max(1, Number(sp.get('guests')) || 1));
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [requestError, setRequestError] = useState<{ text: string; code: string | null } | null>(null);
  const [done, setDone] = useState<{ id: string; code: string } | null>(null);

  useEffect(() => {
    let stop = false;
    apiGet<PublicStay>(`/stays/${encodeURIComponent(params.slug)}`).then((r) => {
      if (stop) return;
      if (r.ok && r.data?.id) {
        setStay(r.data);
        setState('ok');
        apiGet<{ blocked: { start: string; end: string }[] }>(`/stays/${r.data.id}/availability`, { params: { to: addYear() } }).then((a) => !stop && setBlocked(a.data?.blocked ?? []));
      } else setState(r.status === 404 ? 'missing' : 'error');
    });
    return () => {
      stop = true;
    };
  }, [params.slug]);

  // Keep the URL in step with the chosen dates, so the page can be shared or restored after sign-in.
  useEffect(() => {
    const q = new URLSearchParams();
    if (checkIn) q.set('checkIn', checkIn);
    if (checkOut) q.set('checkOut', checkOut);
    if (guests > 1) q.set('guests', String(guests));
    router.replace(`${pathname}${q.toString() ? `?${q}` : ''}`, { scroll: false });
  }, [checkIn, checkOut, guests, pathname, router]);

  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!stay || !checkIn || !checkOut) return;
    let stop = false;
    apiGet<Quote>(`/stays/${stay.id}/quote`, { params: { checkIn, checkOut, guests } }).then((r) => {
      if (stop) return;
      if (r.ok && r.data) setQuote(r.data);
      else setQuoteError(r.error || 'We could not price those dates.');
    });
    return () => {
      stop = true;
    };
  }, [stay, checkIn, checkOut, guests]);

  const photos = useMemo(() => [...(stay?.photos ?? [])].sort((a, b) => a.position - b.position), [stay]);

  const request = useCallback(async () => {
    if (!stay) return;
    if (!user) {
      router.push(loginTo(`${pathname}?${new URLSearchParams({ checkIn, checkOut, guests: String(guests) })}`));
      return;
    }
    setSending(true);
    setRequestError(null);
    const r = await apiPost<{ id: string; code: string }>(
      '/reservations',
      { listingId: stay.id, checkIn, checkOut, guests, ...(message.trim() ? { message: message.trim() } : {}) },
      { headers: { 'Idempotency-Key': newKey() } }
    );
    setSending(false);
    if (r.ok && r.data?.id) setDone({ id: r.data.id, code: r.data.code });
    else setRequestError({ text: r.error || 'Your request was not sent.', code: apiErrorCode(r) });
  }, [stay, user, router, pathname, checkIn, checkOut, guests, message]);

  if (state === 'loading') return <div className="mx-auto max-w-7xl px-4 py-6" aria-busy="true"><div className="aspect-[16/8] animate-pulse rounded-xl bg-secondary" /></div>;
  if (state !== 'ok' || !stay)
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">{state === 'missing' ? 'This stay is not available' : 'We could not load this stay'}</h1>
        <p className="mt-2 text-muted-foreground">{state === 'missing' ? 'It may have been taken offline.' : 'Please check your connection and try again.'}</p>
        <Button className="mt-6" variant="outline" asChild>
          <Link href="/stays/search">Search stays</Link>
        </Button>
      </div>
    );

  const place = [stay.area, stay.county].filter(Boolean).join(', ');
  const policy = POLICY_TEXT[stay.cancellationPolicy];
  const canRequest = stay.takingBookings && !!quote?.available && !sending;

  return (
    <div className="mx-auto max-w-7xl px-4 py-5">
      <nav aria-label="Breadcrumb" className="mb-3 text-sm text-muted-foreground">
        <Link href="/stays/search" className="hover:text-brand-blue hover:underline">
          BnB Stays
        </Link>
        {stay.county ? (
          <>
            {' / '}
            <Link href={`/stays/search?county=${encodeURIComponent(stay.county)}`} className="hover:text-brand-blue hover:underline">
              {stay.county}
            </Link>
          </>
        ) : null}
      </nav>
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{stay.title}</h1>
        {/* W7f (A-66): save this stay. */}
        <StayHeart stayId={stay.id} title={stay.title} back={`/stays/${stay.slug}`} className="shrink-0 border border-[#E2E5EA]" />
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-4 w-4 text-brand-blue" aria-hidden /> {place || 'Kenya'}
        </span>
        <span>{STAY_TYPE_LABEL[stay.stayType]}</span>
        <span>Hosted by {stay.host.name}</span>
      </p>

      {!stay.takingBookings && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">
          <CalendarX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            <span className="font-semibold">Not taking bookings right now.</span> The host has to answer an earlier booking first. You can still look around and save the dates for later.
          </p>
        </div>
      )}

      <div className="mt-4 grid grid-cols-4 gap-2 overflow-hidden rounded-xl">
        {photos.length ? (
          photos.slice(0, 5).map((p, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- photos come from the API origin
            <img key={p.id} src={p.url} alt={p.alt || `${stay.title} — photo ${i + 1}`} className={i === 0 ? 'col-span-4 aspect-[16/9] w-full object-cover md:col-span-2 md:row-span-2 md:aspect-auto md:h-full' : 'hidden aspect-[4/3] w-full object-cover md:block'} />
          ))
        ) : (
          <div className="col-span-4 flex aspect-[16/7] items-center justify-center bg-secondary text-muted-foreground">No photos yet</div>
        )}
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-7">
          <section aria-label="Key facts" className="flex flex-wrap gap-2 text-sm">
            <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1">
              <Users className="h-4 w-4" aria-hidden /> Up to {plural(stay.maxGuests, 'guest')}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1">
              <BedDouble className="h-4 w-4" aria-hidden /> {plural(stay.bedrooms, 'bedroom')} · {plural(stay.beds, 'bed')}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1">
              <Bath className="h-4 w-4" aria-hidden /> {plural(stay.bathrooms, 'bathroom')}
            </span>
            {stay.propertyType ? <span className="rounded-full bg-secondary px-3 py-1">{stay.propertyType}</span> : null}
          </section>
          <section>
            <h2 className="mb-2 text-lg font-semibold">About this stay</h2>
            <p className="whitespace-pre-line leading-relaxed text-foreground/90">{stay.description}</p>
          </section>
          {stay.amenities.length > 0 && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">What this place offers</h2>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {stay.amenities.map((a) => (
                  <li key={a} className="rounded-lg border px-3 py-2 text-sm">
                    {a}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h2 className="mb-2 text-lg font-semibold">Availability</h2>
            <div className="rounded-xl border p-3">
              <AvailabilityCalendar
                blocked={blocked}
                checkIn={checkIn}
                checkOut={checkOut}
                onChange={(a, b) => {
                  setCheckIn(a);
                  setCheckOut(b);
                }}
              />
            </div>
          </section>
          <section className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border p-4">
              <h2 className="mb-1 flex items-center gap-2 font-semibold">
                <Clock className="h-4 w-4 text-brand-blue" aria-hidden /> Check-in and check-out
              </h2>
              <p className="text-sm text-foreground/90">
                Check-in from {stay.checkInTime} · check-out by {stay.checkOutTime}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Minimum stay {plural(stay.minNights, 'night')}
                {stay.maxNights ? `, maximum ${plural(stay.maxNights, 'night')}` : ''}.
              </p>
            </div>
            <div className="rounded-xl border p-4">
              <h2 className="mb-1 flex items-center gap-2 font-semibold">
                <ShieldCheck className="h-4 w-4 text-brand-blue" aria-hidden /> Cancellation: {policy.name}
              </h2>
              <p className="text-sm text-foreground/90">{policy.text}</p>
              <p className="mt-1 text-xs text-muted-foreground">Refunds are paid by the host, not by CribSpot.</p>
            </div>
          </section>
          <section>
            <h2 className="mb-2 text-lg font-semibold">Where you will be</h2>
            <p className="mb-2 text-foreground/90">{place || 'Kenya'}</p>
            <StayMap lat={stay.approxLat} lng={stay.approxLng} label={`Approximate area of ${stay.title}`} />
          </section>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-xl border bg-white p-4 shadow-card">
            {done ? (
              <div role="status">
                <h2 className="text-lg font-semibold">Request sent</h2>
                <p className="mt-1 text-sm text-foreground/90">
                  Your booking code is <span className="font-semibold">{done.code}</span>. The host has {formatHours(rules.bnb.timing.hostAnswerHours)} to answer; we will notify you either way.
                </p>
                <p className="mt-2 text-sm text-muted-foreground">Do not pay anything yet. If the host accepts, your trip page shows how to pay: with M-PESA to CribSpot (pay now) or to the host on arrival or at check-out.</p>
                <div className="mt-4 flex flex-col gap-2">
                  {ROUTES.trips ? (
                    <Button asChild>
                      <Link href={`${ROUTES.trips}/${done.id}`}>View your trip</Link>
                    </Button>
                  ) : null}
                  <Button variant="outline" asChild>
                    <Link href={ROUTES.messages}>Message the host</Link>
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <p>
                  <span className="text-2xl font-bold">{perNight(stay.nightlyPriceKes)}</span>
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border p-2 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Check-in</p>
                    <p className="font-medium">{checkIn ? dateLabel(checkIn) : 'Add date'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Check-out</p>
                    <p className="font-medium">{checkOut ? dateLabel(checkOut) : 'Add date'}</p>
                  </div>
                </div>
                <div className="mt-2">
                  <Label htmlFor="guests">Guests</Label>
                  <select id="guests" className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm" value={guests} onChange={(e) => setGuests(Number(e.target.value))}>
                    {Array.from({ length: stay.maxGuests }, (_, i) => i + 1).map((g) => (
                      <option key={g} value={g}>
                        {plural(g, 'guest')}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-muted-foreground">This stay sleeps up to {plural(stay.maxGuests, 'guest')}.</p>
                </div>

                {!checkIn || !checkOut ? (
                  <p className="mt-3 text-sm text-muted-foreground">Choose your dates in the calendar to see the total.</p>
                ) : quoteError ? (
                  <p className="mt-3 text-sm text-red-700" role="alert">
                    {quoteError}
                  </p>
                ) : !quote ? (
                  <div className="mt-3 h-24 animate-pulse rounded-lg bg-secondary" aria-busy="true" />
                ) : (
                  <dl className="mt-3 space-y-1.5 text-sm" aria-label="Price breakdown">
                    <div className="flex justify-between">
                      <dt>
                        {kes(quote.nightlyPriceKes)} × {plural(quote.nights, 'night')}
                      </dt>
                      <dd>{kes(quote.subtotalKes)}</dd>
                    </div>
                    {quote.fees.map((f) => (
                      <div key={`f-${f.label}`} className="flex justify-between">
                        <dt>{f.label}</dt>
                        <dd>{kes(f.amountKes)}</dd>
                      </div>
                    ))}
                    {quote.discounts.map((d) => (
                      <div key={`d-${d.label}`} className="flex justify-between text-green-800">
                        <dt>{d.label}</dt>
                        <dd>− {kes(d.amountKes)}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between border-t pt-2 text-base font-semibold">
                      <dt>Total</dt>
                      <dd>{kes(quote.totalKes)}</dd>
                    </div>
                    {quote.problems.length > 0 && (
                      <ul className="mt-2 space-y-1 rounded-lg bg-secondary p-2 text-sm" role="alert">
                        {quote.problems.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    )}
                  </dl>
                )}

                {quote?.available && stay.takingBookings && (
                  <div className="mt-3">
                    <Label htmlFor="msg">Message to the host (optional)</Label>
                    <Textarea id="msg" rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Say hello and share your plans." />
                  </div>
                )}

                {requestError && (
                  <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-800" role="alert">
                    <p>{requestError.text}</p>
                    {requestError.code === 'PROFILE_INCOMPLETE' ? (
                      <Link href={settingsFor(user?.role)} className="mt-1 inline-block font-medium underline">
                        Add your phone number
                      </Link>
                    ) : null}
                  </div>
                )}

                <Button className="mt-4 w-full" size="lg" disabled={!!user && !canRequest} onClick={request}>
                  {sending ? 'Sending request…' : user ? 'Request to book' : 'Sign in to request'}
                </Button>
                <p className="mt-2 text-center text-xs text-muted-foreground">You will not be charged by CribSpot. The host answers {within(rules.bnb.timing.hostAnswerHours)}.</p>
              </>
            )}
          </div>
          <section className="mt-4 rounded-xl border bg-white p-4" aria-labelledby="contact-host">
            <h2 id="contact-host" className="text-lg font-semibold">
              Contact the host
            </h2>
            <p className="mb-3 font-medium text-brand-blue">{stay.host.name}</p>
            <PhoneReveal who="host" reveal={() => revealStayHostPhone(stay.id)} />
            <p className="mt-2 text-xs text-muted-foreground">Booking through CribSpot keeps your dates held and gives you a way to raise a problem.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function addYear() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 365);
  return d.toISOString().slice(0, 10);
}
