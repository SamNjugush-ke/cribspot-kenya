'use client';
// frontend/src/app/dashboard/lister/stays/[id]/page.tsx — the BnB stay editor (W4-B5, spec §8, §17.2).
// Sections save separately through PATCH /host/stays/{id}; photos, calendar blocks and publishing use their
// own endpoints. The publish checklist comes from the server (publishProblems). Exact location and check-in
// details are private: guests see them only once a booking is confirmed.
import { currentRules, usePlatformRules } from '@/lib/platformRules';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, ImagePlus, Lock, Trash2 } from 'lucide-react';
import Guard from '@/components/auth/Guard';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import { confirmAction, notify } from '@/lib/feedback';
import { dateLabel, kes } from '@/lib/format';
import { STAY_STATUS_LABEL, type HostStay } from '@/lib/hostStays';
import { KENYA_COUNTIES } from '@/lib/constants';
import { addDays, parseMapLink, POLICY_TEXT, STAY_TYPE_LABEL, todayNairobi, type StayType } from '@/lib/stays';
import { StayMap } from '@/components/stays/StayMap';
import { Button } from '@/components/ui/button';
import { DataTable, EmptyState, FormSection, PageHeader, SideSticky, type Column } from '@/components/dashboard/blocks';
import { ReservationPill } from '@/components/dashboard/ReservationPill';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { Reservation } from '@/lib/reservations';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const card = 'rounded-[18px] border border-[#E8EBF0] bg-white p-4 md:p-5';
const select = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-sm';
type Block = { id: string; kind: 'RESERVATION' | 'HOST_BLOCK'; start: string; end: string; note: string | null; reservation: { code: string; status: string } | null };
type Charge = { label: string; kind: 'FEE' | 'DISCOUNT'; amountKes: number };

const int = (v: string) => (v.trim() === '' ? null : Math.max(0, Math.floor(Number(v.replace(/[^\d]/g, '')) || 0)));
const nul = (v: string) => (v.trim() ? v.trim() : null);

export default function StayEditorPage({ params }: { params: { id: string } }) {
  const sp = useSearchParams();
  const isNew = sp.get('new') === '1';
  const tab0 = ['details', 'calendar', 'bookings'].find((t) => t === sp.get('tab')) ?? 'details';
  const [s, setS] = useState<HostStay | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading');
  const load = useCallback(async () => {
    const r = await apiGet<HostStay>(`/host/stays/${params.id}`);
    if (r.ok && r.data) {
      setS(r.data);
      setState('ok');
    } else setState('missing');
  }, [params.id]);
  useEffect(() => {
    load();
  }, [load]);

  if (state === 'loading') return <div className="h-64 animate-pulse rounded-xl bg-secondary" aria-busy="true" />;
  if (!s)
    return (
      <div className={`${card} text-center`}>
        <p className="font-semibold">Stay not found</p>
        <Button variant="outline" className="mt-3" asChild>
          <Link href="/dashboard/lister/stays">Back to my stays</Link>
        </Button>
      </div>
    );

  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <Link href="/dashboard/lister/stays" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
          <ArrowLeft className="h-4 w-4" aria-hidden /> My stays
        </Link>
        <PageHeader
          title={s.title}
          description={`${STAY_STATUS_LABEL[s.status]}${isNew ? ' · saved as a draft' : ''}. Each section saves on its own.`}
        />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Tabs defaultValue={tab0} className="min-w-0">
            <TabsList aria-label="Stay editor sections" className="mb-4 h-auto flex-wrap gap-1 rounded-xl bg-[#EEF1F5] p-1">
              <TabsTrigger value="details" className="rounded-[9px] px-3 py-1.5 text-[13px] font-semibold">Details</TabsTrigger>
              <TabsTrigger value="calendar" className="rounded-[9px] px-3 py-1.5 text-[13px] font-semibold">Calendar</TabsTrigger>
              <TabsTrigger value="bookings" className="rounded-[9px] px-3 py-1.5 text-[13px] font-semibold">Bookings</TabsTrigger>
            </TabsList>
            {/* forceMount keeps unsaved edits when the host switches tabs */}
            <TabsContent value="details" forceMount className="mt-0 space-y-5 data-[state=inactive]:hidden">
              <DetailsForm s={s} onSaved={setS} />
              <PhotosSection s={s} onChange={load} />
              <PriceForm s={s} onSaved={setS} />
              <LocationForm s={s} onSaved={setS} />
            </TabsContent>
            <TabsContent value="calendar" forceMount className="mt-0 data-[state=inactive]:hidden">
              <CalendarSection s={s} />
            </TabsContent>
            <TabsContent value="bookings" forceMount className="mt-0 data-[state=inactive]:hidden">
              <BookingsSection stayId={s.id} />
            </TabsContent>
          </Tabs>
          <SideSticky>
            <Checklist s={s} onChange={load} />
          </SideSticky>
        </div>
      </div>
    </Guard>
  );
}

/** The stay's bookings (from the host's reservations), each linking to its reservation page. */
function BookingsSection({ stayId }: { stayId: string }) {
  const [rows, setRows] = useState<Reservation[] | null>(null);
  useEffect(() => {
    apiGet<Reservation[]>('/host/reservations').then((r) => setRows((r.ok && Array.isArray(r.data) ? r.data : []).filter((x) => x.listing.id === stayId)));
  }, [stayId]);
  const columns: Column<Reservation>[] = [
    {
      key: 'code',
      header: 'Booking',
      cell: (r) => (
        <Link href={`/dashboard/lister/reservations/${r.id}`} className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]">
          {r.code}
        </Link>
      ),
    },
    { key: 'dates', header: 'Dates', cell: (r) => <span className="whitespace-nowrap">{dateLabel(r.checkIn)} – {dateLabel(r.checkOut)}</span> },
    { key: 'guests', header: 'Guests', cell: (r) => r.guests },
    { key: 'status', header: 'Status', cell: (r) => <ReservationPill r={r} /> },
    { key: 'total', header: 'Total', cell: (r) => <span className="whitespace-nowrap">{kes(r.price.totalKes)}</span> },
  ];
  return (
    <DataTable
      caption="Bookings for this stay"
      rows={rows ?? []}
      columns={columns}
      rowKey={(r) => r.id}
      loading={!rows}
      pageSize={10}
      empty={<EmptyState title="No bookings yet" text="Requests for this stay appear here and under Reservations." />}
    />
  );
}

function useSave(id: string, onSaved: (s: HostStay) => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (body: Record<string, unknown>, done = 'Saved.') => {
    setBusy(true);
    setErr(null);
    const r = await apiPatch<HostStay>(`/host/stays/${id}`, body);
    setBusy(false);
    if (r.ok && r.data) {
      onSaved(r.data);
      notify(done);
      return true;
    }
    setErr(r.error || 'Not saved.');
    return false;
  };
  return { busy, err, save };
}

function SaveRow({ busy, err, label = 'Save' }: { busy: boolean; err: string | null; label?: string }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={busy}>
        {busy ? 'Saving…' : label}
      </Button>
      {err ? (
        <p className="text-sm text-red-700" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}

function DetailsForm({ s, onSaved }: { s: HostStay; onSaved: (s: HostStay) => void }) {
  const rules = usePlatformRules();
  const { busy, err, save } = useSave(s.id, onSaved);
  const [f, setF] = useState({
    title: s.title,
    description: s.description,
    stayType: s.stayType,
    propertyType: s.propertyType ?? '',
    bedrooms: String(s.bedrooms),
    beds: String(s.beds),
    bathrooms: String(s.bathrooms),
    maxGuests: String(s.maxGuests),
    amenities: s.amenities,
  });
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    apiGet<{ name: string; scope?: string }[]>('/amenities').then((r) => Array.isArray(r.data) && setNames(r.data.filter((a) => a.scope !== 'RENTAL').map((a) => a.name).sort()));
  }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <FormSection id="det" title="About the stay" description="What guests see first: the name, the kind of place and what it offers.">
    <form
      aria-labelledby="det"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          title: f.title.trim(),
          description: f.description.trim(),
          stayType: f.stayType,
          propertyType: nul(f.propertyType),
          bedrooms: int(f.bedrooms) ?? 0,
          beds: int(f.beds) ?? 0,
          bathrooms: int(f.bathrooms) ?? 0,
          maxGuests: Math.max(1, int(f.maxGuests) ?? 1),
          amenities: f.amenities,
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="d-title">Name</Label>
          <Input id="d-title" value={f.title} onChange={set('title')} maxLength={120} required />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="d-desc">Description</Label>
          <Textarea id="d-desc" rows={6} value={f.description} onChange={set('description')} maxLength={5000} aria-describedby="d-desc-h" />
          <p id="d-desc-h" className="mt-1 text-xs text-muted-foreground">
            At least {rules.listings.descriptionMinChars} characters. {f.description.trim().length} so far.
          </p>
        </div>
        <div>
          <Label htmlFor="d-type">Type of stay</Label>
          <select id="d-type" className={select} value={f.stayType} onChange={set('stayType')}>
            {(Object.keys(STAY_TYPE_LABEL) as StayType[]).map((k) => (
              <option key={k} value={k}>
                {STAY_TYPE_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="d-pt">Kind of building (optional)</Label>
          <Input id="d-pt" value={f.propertyType} onChange={set('propertyType')} maxLength={60} placeholder="e.g. Cottage, Apartment" />
        </div>
        {(
          [
            ['maxGuests', 'Maximum guests'],
            ['bedrooms', 'Bedrooms'],
            ['beds', 'Beds'],
            ['bathrooms', 'Bathrooms'],
          ] as const
        ).map(([k, l]) => (
          <div key={k}>
            <Label htmlFor={`d-${k}`}>{l}</Label>
            <Input id={`d-${k}`} inputMode="numeric" value={f[k]} onChange={set(k)} />
          </div>
        ))}
      </div>
      {names.length > 0 && (
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Amenities</legend>
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {names.map((n) => (
              <label key={n} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[#004AAD]" checked={f.amenities.includes(n)} onChange={() => setF({ ...f, amenities: f.amenities.includes(n) ? f.amenities.filter((x) => x !== n) : [...f.amenities, n] })} />
                {n}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <SaveRow busy={busy} err={err} />
    </form>
    </FormSection>
  );
}

function PriceForm({ s, onSaved }: { s: HostStay; onSaved: (s: HostStay) => void }) {
  const { busy, err, save } = useSave(s.id, onSaved);
  const [price, setPrice] = useState(String(s.nightlyPriceKes || ''));
  const [minN, setMinN] = useState(String(s.minNights));
  const [maxN, setMaxN] = useState(s.maxNights ? String(s.maxNights) : '');
  const [policy, setPolicy] = useState(s.cancellationPolicy);
  const [inT, setInT] = useState(s.checkInTime);
  const [outT, setOutT] = useState(s.checkOutTime);
  const [charges, setCharges] = useState<Charge[]>(s.charges as Charge[]);
  const upd = (i: number, c: Partial<Charge>) => setCharges(charges.map((x, j) => (i === j ? { ...x, ...c } : x)));
  return (
    <FormSection id="pr" title="Price, rules and times" description="Price per night, one-off fees or discounts, nights, check-in and check-out, cancellation policy.">
    <form
      aria-labelledby="pr"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          nightlyPriceKes: int(price) ?? 0,
          minNights: Math.max(1, int(minN) ?? 1),
          maxNights: int(maxN),
          cancellationPolicy: policy,
          checkInTime: inT,
          checkOutTime: outT,
          charges: charges.filter((c) => c.label.trim() && c.amountKes > 0).map((c) => ({ label: c.label.trim(), kind: c.kind, amountKes: c.amountKes })),
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="p-n">Price per night (KES)</Label>
          <Input id="p-n" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="p-min">Minimum nights</Label>
          <Input id="p-min" inputMode="numeric" value={minN} onChange={(e) => setMinN(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="p-max">Maximum nights (optional)</Label>
          <Input id="p-max" inputMode="numeric" value={maxN} onChange={(e) => setMaxN(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="p-in">Check-in from</Label>
          <Input id="p-in" type="time" value={inT} onChange={(e) => setInT(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="p-out">Check-out by</Label>
          <Input id="p-out" type="time" value={outT} onChange={(e) => setOutT(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="p-pol">Cancellation policy</Label>
          <select id="p-pol" className={select} value={policy} onChange={(e) => setPolicy(e.target.value as HostStay['cancellationPolicy'])}>
            {(['FLEXIBLE', 'MODERATE', 'FIRM'] as const).map((p) => (
              <option key={p} value={p}>
                {POLICY_TEXT[p].name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{POLICY_TEXT[policy].text}</p>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">One-off fees and discounts</legend>
        <p className="text-xs text-muted-foreground">Each is applied once per booking, for example a cleaning fee.</p>
        <ul className="mt-2 space-y-2">
          {charges.map((c, i) => (
            <li key={i} className="grid grid-cols-[1fr_auto_7rem_auto] items-center gap-2">
              <Input aria-label="Label" value={c.label} maxLength={80} onChange={(e) => upd(i, { label: e.target.value })} placeholder="Cleaning fee" />
              <select aria-label="Fee or discount" className={`${select} w-auto`} value={c.kind} onChange={(e) => upd(i, { kind: e.target.value as Charge['kind'] })}>
                <option value="FEE">Fee</option>
                <option value="DISCOUNT">Discount</option>
              </select>
              <Input aria-label="Amount in KES" inputMode="numeric" value={c.amountKes ? String(c.amountKes) : ''} onChange={(e) => upd(i, { amountKes: int(e.target.value) ?? 0 })} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${c.label || 'this line'}`} onClick={() => setCharges(charges.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setCharges([...charges, { label: '', kind: 'FEE', amountKes: 0 }])}>
          Add a fee or discount
        </Button>
        {(() => {
          // U-16 (warning only; the server rule waits for the owner's decision): the shortest booking's total.
          const nightly = int(price) ?? 0;
          const fees = charges.filter((c) => c.kind === 'FEE').reduce((n, c) => n + (c.amountKes || 0), 0);
          const discounts = charges.filter((c) => c.kind === 'DISCOUNT').reduce((n, c) => n + (c.amountKes || 0), 0);
          const shortest = nightly * Math.max(1, int(minN) ?? 1) + fees;
          return discounts > 0 && discounts >= shortest ? (
            <p className="mt-2 flex gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-950" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Your discounts can reduce a booking to KES 0.
            </p>
          ) : null;
        })()}
      </fieldset>
      <SaveRow busy={busy} err={err} />
    </form>
    </FormSection>
  );
}

function LocationForm({ s, onSaved }: { s: HostStay; onSaved: (s: HostStay) => void }) {
  const { busy, err, save } = useSave(s.id, onSaved);
  const [f, setF] = useState({
    county: s.county ?? '',
    area: s.area ?? '',
    mapLink: s.mapLink ?? '',
    lat: s.exactLat != null ? String(s.exactLat) : '',
    lng: s.exactLng != null ? String(s.exactLng) : '',
    estate: s.estate ?? '',
    building: s.building ?? '',
    floor: s.floor ?? '',
    houseNumber: s.houseNumber ?? '',
    checkInDetails: s.checkInDetails ?? '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <FormSection id="loc" title="Location" description="County and area are public. The exact pin and address stay private until a booking is confirmed.">
    <form
      aria-labelledby="loc"
      onSubmit={(e) => {
        e.preventDefault();
        const lat = f.lat.trim() ? Number(f.lat) : null;
        const lng = f.lng.trim() ? Number(f.lng) : null;
        const body: Record<string, unknown> = {
          county: nul(f.county),
          area: nul(f.area),
          mapLink: nul(f.mapLink),
          estate: nul(f.estate),
          building: nul(f.building),
          floor: nul(f.floor),
          houseNumber: nul(f.houseNumber),
          checkInDetails: nul(f.checkInDetails),
        };
        if (!f.mapLink.trim() || f.lat.trim() || f.lng.trim()) {
          body.exactLat = Number.isFinite(lat as number) ? lat : null;
          body.exactLng = Number.isFinite(lng as number) ? lng : null;
        }
        save(body);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="l-c">County</Label>
          <select id="l-c" className={select} value={f.county} onChange={set('county')}>
            <option value="">Choose a county</option>
            {KENYA_COUNTIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="l-a">Area</Label>
          <Input id="l-a" value={f.area} onChange={set('area')} maxLength={100} placeholder="e.g. Karen" />
        </div>
      </div>
      <div className="mt-4 rounded-lg bg-secondary p-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Lock className="h-4 w-4 text-brand-blue" aria-hidden /> Private until a booking is confirmed
        </p>
        <p className="text-xs text-muted-foreground">The public sees only the county, area and an approximate circle on the map.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="l-ml">Map link (Google Maps or OpenStreetMap)</Label>
            <Input id="l-ml" value={f.mapLink} onChange={set('mapLink')} maxLength={2048} placeholder="Paste a link to the exact location" aria-describedby="l-ml-help" />
            {(() => {
              const link = f.mapLink.trim();
              const hit = link ? parseMapLink(link) : null;
              return (
                <p id="l-ml-help" className={`mt-1 text-xs ${link && !hit ? 'text-amber-800' : 'text-muted-foreground'}`} role="status">
                  {!link
                    ? 'The coordinates are read from the link when it contains them. Or enter them below.'
                    : hit
                      ? `Coordinates found: latitude ${hit.lat}, longitude ${hit.lng}. They are saved with this section.`
                      : 'Could not read coordinates from this link. Enter the latitude and longitude below, or paste a link that shows them (for example one with “@-1.29,36.82”).'}
                </p>
              );
            })()}
          </div>
          <div>
            <Label htmlFor="l-lat">Latitude</Label>
            <Input id="l-lat" inputMode="decimal" value={f.lat} onChange={set('lat')} placeholder="-1.2921" />
          </div>
          <div>
            <Label htmlFor="l-lng">Longitude</Label>
            <Input id="l-lng" inputMode="decimal" value={f.lng} onChange={set('lng')} placeholder="36.8219" />
          </div>
          {(
            [
              ['estate', 'Estate'],
              ['building', 'Building'],
              ['floor', 'Floor'],
              ['houseNumber', 'House or door number'],
            ] as const
          ).map(([k, l]) => (
            <div key={k}>
              <Label htmlFor={`l-${k}`}>{l}</Label>
              <Input id={`l-${k}`} value={f[k]} onChange={set(k)} maxLength={k === 'floor' || k === 'houseNumber' ? 40 : 120} />
            </div>
          ))}
          <div className="sm:col-span-2">
            <Label htmlFor="l-ci">Check-in details</Label>
            <Textarea id="l-ci" rows={3} value={f.checkInDetails} onChange={set('checkInDetails')} maxLength={2000} placeholder="How guests get in: who meets them, where the key is, gate codes." />
          </div>
        </div>
      </div>
      {s.exactLat != null && s.exactLng != null ? (
        <div className="mt-4">
          <StayMap lat={s.exactLat} lng={s.exactLng} exact label={`Exact location of ${s.title}`} caption="Your exact pin. Guests see only an approximate circle near it until you confirm their booking." />
        </div>
      ) : null}
      <SaveRow busy={busy} err={err} />
    </form>
    </FormSection>
  );
}

function PhotosSection({ s, onChange }: { s: HostStay; onChange: () => void }) {
  const photos = useMemo(() => [...s.photos].sort((a, b) => a.position - b.position), [s.photos]);
  const [busy, setBusy] = useState(false);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    for (const file of Array.from(files)) {
      const fd = new FormData();
      fd.append('file', file);
      const r = await apiPost(`/host/stays/${s.id}/photos`, fd);
      if (!r.ok) notify(r.error || `${file.name} was not uploaded.`, 'error');
    }
    setBusy(false);
    onChange();
  };
  const move = async (i: number, d: -1 | 1) => {
    const ids = photos.map((p) => p.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    const r = await apiPut(`/host/stays/${s.id}/photos/order`, { photoIds: ids });
    if (!r.ok) notify(r.error || 'Not reordered.', 'error');
    onChange();
  };
  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Remove this photo?', confirmLabel: 'Remove', destructive: true }))) return;
    const r = await apiDelete(`/host/stays/${s.id}/photos/${id}`);
    if (!r.ok) notify(r.error || 'Not removed.', 'error');
    onChange();
  };
  return (
    <FormSection id="ph" title="Photos" description="JPEG, PNG or WebP, up to 20 photos. The first one is the cover.">
      {photos.length ? (
        <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((p, i) => (
            <li key={p.id} className="overflow-hidden rounded-lg border">
              {/* eslint-disable-next-line @next/next/no-img-element -- photo from the API origin */}
              <img src={p.url} alt={p.alt || `Photo ${i + 1}`} className="aspect-[4/3] w-full object-cover" />
              <div className="flex items-center justify-between p-1">
                <span className="px-1 text-xs text-muted-foreground">{i === 0 ? 'Cover' : `Photo ${i + 1}`}</span>
                <span className="flex">
                  <Button type="button" variant="ghost" size="icon" disabled={i === 0} aria-label={`Move photo ${i + 1} earlier`} onClick={() => move(i, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" disabled={i === photos.length - 1} aria-label={`Move photo ${i + 1} later`} onClick={() => move(i, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove photo ${i + 1}`} onClick={() => remove(p.id)}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-4 py-3 text-sm font-medium text-brand-blue hover:bg-accent">
        <ImagePlus className="h-4 w-4" aria-hidden /> {busy ? 'Uploading…' : 'Add photos'}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={busy} onChange={(e) => upload(e.target.files)} />
      </label>
    </FormSection>
  );
}

function CalendarSection({ s }: { s: HostStay }) {
  const today = todayNairobi();
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    apiGet<Block[]>(`/host/stays/${s.id}/blocks`).then((r) => setBlocks(r.ok && Array.isArray(r.data) ? r.data : []));
  }, [s.id]);
  useEffect(load, [load]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    // U-13: explain a wrong range instead of letting the browser silently refuse the form.
    if (!start || !end) return setErr('Choose the first night and the date the stay is available again.');
    if (start < today) return setErr('The first night cannot be in the past.');
    if (end <= start) return setErr('‘Available again from’ must be after the first night.');
    const r = await apiPost(`/host/stays/${s.id}/blocks`, { startDate: start, endDate: end, ...(note.trim() ? { note: note.trim() } : {}) });
    if (r.ok) {
      setStart('');
      setEnd('');
      setNote('');
      notify('Dates blocked.');
      load();
    } else setErr(r.error || 'Those dates were not blocked.');
  };
  const remove = async (b: Block) => {
    if (!(await confirmAction({ title: 'Open these dates again?', description: `${dateLabel(b.start)} – ${dateLabel(b.end)} become bookable.`, confirmLabel: 'Open dates' }))) return;
    const r = await apiDelete(`/host/stays/${s.id}/blocks/${b.id}`);
    if (!r.ok) notify(r.error || 'Not removed.', 'error');
    load();
  };
  return (
    <FormSection id="cal" title="Calendar" description="Block nights you are not available. Booked nights are blocked automatically.">
      <form onSubmit={add} noValidate className="grid gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto] sm:items-end">
        <div>
          <Label htmlFor="b-s">First night</Label>
          <Input id="b-s" type="date" min={today} value={start} onChange={(e) => { setStart(e.target.value); if (!end || end <= e.target.value) setEnd(e.target.value ? addDays(e.target.value, 1) : ''); }} required />
        </div>
        <div>
          <Label htmlFor="b-e">Available again from</Label>
          <Input id="b-e" type="date" min={start ? addDays(start, 1) : addDays(today, 1)} value={end} onChange={(e) => setEnd(e.target.value)} required aria-invalid={!!err} aria-describedby={err ? 'block-err' : undefined} />
        </div>
        <div>
          <Label htmlFor="b-n">Note (only you see it)</Label>
          <Input id="b-n" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit">Block</Button>
      </form>
      {err ? (
        <p id="block-err" className="mt-2 text-sm text-red-700" role="alert">
          {err}
        </p>
      ) : null}
      {!blocks ? null : blocks.length ? (
        <ul className="mt-3 divide-y rounded-lg border">
          {blocks.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
              <span>
                <span className="font-medium">
                  {dateLabel(b.start)} – {dateLabel(b.end)}
                </span>{' '}
                <span className="text-muted-foreground">{b.kind === 'RESERVATION' ? `Booking ${b.reservation?.code ?? ''}` : b.note || 'Blocked by you'}</span>
              </span>
              {b.kind === 'HOST_BLOCK' ? (
                <Button size="sm" variant="ghost" onClick={() => remove(b)}>
                  Open dates
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">No blocked or booked nights ahead.</p>
      )}
    </FormSection>
  );
}

function Checklist({ s, onChange }: { s: HostStay; onChange: () => void }) {
  const items = [
    ['title', 'A name'],
    ['county', 'A county'],
    ['photos', 'At least one photo'],
    ['description', `A description of at least ${currentRules().listings.descriptionMinChars} characters`],
    ['nightlyPriceKes', 'A price per night'],
    ['maxGuests', 'How many guests can stay'],
  ];
  const missing = new Set(s.publishProblems.map((p) => p.field));
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    apiGet<{ totals: { stayListings: { remaining: number } } }>('/me/allowances').then((r) => r.ok && r.data && setLeft(r.data.totals.stayListings.remaining));
  }, [s.status]);
  return (
    <section className={card} aria-labelledby="chk">
      <h2 id="chk" className="text-base font-bold text-[#00214F]">
        {s.status === 'PUBLISHED' ? 'Listing checklist' : 'Ready to publish?'}
      </h2>
      <ul className="mt-2 space-y-1.5 text-sm">
        {items.map(([k, l]) => (
          <li key={k} className={`flex items-center gap-2 ${missing.has(k) ? 'text-[#8A5A00]' : ''}`}>
            <CheckCircle2 className={`h-4 w-4 ${missing.has(k) ? 'text-[#8A93A3]' : 'text-[#1D8A4E]'}`} aria-hidden />
            {l} <span className="sr-only">{missing.has(k) ? '(missing)' : '(done)'}</span>
          </li>
        ))}
      </ul>
      {s.publishProblems.length ? (
        <ul className="mt-3 space-y-1 text-sm text-[#8A5A00]">
          {s.publishProblems.map((p) => (
            <li key={p.code}>{p.message}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-[#1D6B43]">Everything needed is in place.</p>
      )}
      <div className="mt-4">
        <PublishPanel s={s} onChange={onChange} />
      </div>
      {s.status !== 'PUBLISHED' && s.status !== 'SUSPENDED' && left !== null ? (
        <p className="mt-2 text-xs text-[#5F6673]">
          Publishing uses 1 BnB listing allowance. You have {left} left.
        </p>
      ) : null}
      <p className="mt-3 text-xs text-[#5F6673]">Price shown to guests: {kes(s.nightlyPriceKes)}/night, plus your fees and minus your discounts.</p>
    </section>
  );
}

function PublishPanel({ s, onChange }: { s: HostStay; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (action: 'publish' | 'unpublish') => {
    const ok = await confirmAction(
      action === 'publish'
        ? { title: 'Publish this stay?', description: 'Publishing uses one BnB listing allowance from the package that expires soonest.', confirmLabel: 'Publish' }
        : { title: 'Take this stay offline?', description: 'The allowance is not returned: publishing again uses another one. Edit it while live instead if you can.', confirmLabel: 'Take offline', destructive: true }
    );
    if (!ok) return;
    setBusy(true);
    const r = await apiPost(`/host/stays/${s.id}/${action}`);
    setBusy(false);
    if (r.ok) {
      notify(action === 'publish' ? 'Stay published.' : 'Stay taken offline.');
      onChange();
    } else notify(r.error || 'That did not work.', 'error');
  };
  if (s.status === 'SUSPENDED') return <p className="text-sm text-red-800">Suspended by CribSpot{s.suspendedReason ? `: ${s.suspendedReason}` : ''}</p>;
  return s.status === 'PUBLISHED' ? (
    <div className="flex gap-2">
      <Button variant="outline" asChild>
        <Link href={`/stays/${encodeURIComponent(s.slug)}`}>View public page</Link>
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => run('unpublish')}>
        Take offline
      </Button>
    </div>
  ) : (
    <Button disabled={busy || s.publishProblems.length > 0} onClick={() => run('publish')}>
      Publish
    </Button>
  );
}
