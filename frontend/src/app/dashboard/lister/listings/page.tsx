'use client';

import { currentRules } from '@/lib/platformRules';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { toast } from 'sonner';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import ImageUploader, { type ImageItem } from '@/components/listing/ImageUploader';
import { AMENITIES, amenityLabel, KENYA_ADMIN } from '@/lib/constants';
import { bedroomsText, plural } from '@/lib/format';
import { DataTable, EmptyState, PageHeader, StatusPill, type Column } from '@/components/dashboard/blocks';
import { ListingCell, ListingTabs, RowMenu } from '@/components/host/ListingTabs';
import { useBnbEnabled } from '@/lib/hostStays';
import { bedroomsForType, descriptionError, descriptionHint, serverProblems, UNIT_TYPE_OPTIONS, unitErrors, unitTypeGroup } from '@/lib/listingRules';

import {
  AlertTriangle,
  Bath,
  BedDouble,
  CheckCircle2,
  Loader2,
  UploadCloud,
} from 'lucide-react';

type Unit = {
  id?: string;
  bedrooms: number;
  bathrooms: number;
  rent: number;
  type: string;
  available?: number;
  count?: number;
  rented?: number;
  status?: string;
};

type Property = {
  id: string;
  title: string;
  description?: string | null;
  location: string;
  county?: string | null;
  constituency?: string | null;
  ward?: string | null;
  area?: string | null;
  createdAt: string;
  updatedAt?: string;
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';
  featured?: boolean;
  consumedSlot?: boolean;
  images: { id?: string; url: string }[];
  units: Unit[];
  amenities?: { amenity: { id?: string; name: string } }[];
};

type UsageResponse = {
  usedListings?: number;
  remainingListings?: number;
  totalListings?: number;
  usedFeatured?: number;
  remainingFeatured?: number;
  totalFeatured?: number;
  activeCount?: number;
  listings?: { used: number; remaining: number; total: number };
  featured?: { used: number; remaining: number; total: number };
};

type PublishValidation = {
  ok: boolean;
  missing: string[];
};

type AdminMap = Record<string, { constituencies: Record<string, { wards: string[] }> }>;
const ADMIN: AdminMap = KENYA_ADMIN as unknown as AdminMap;

const DEFAULT_UNIT: Unit = {
  bedrooms: 1,
  bathrooms: 1,
  rent: 0,
  type: 'Apartment',
  available: 1,
  count: 1,
  rented: 0,
  status: 'AVAILABLE',
};

function fmtKES(n: number) {
  try {
    return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  } catch {
    return String(n);
  }
}

function trim(v: unknown) {
  return typeof v === 'string' ? v.trim() : '';
}

function toNumber(v: unknown, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** U-24: rental allowances only, from GET /me/allowances (never a total mixed with other package types). */
async function loadRentalUsage(): Promise<UsageResponse | null> {
  const res = await apiGet<any>('/me/allowances', { cache: 'no-store' as any });
  if (!res.ok || !res.data?.totals) return null;
  const t = res.data.totals;
  const pick = (k: { remaining?: number; used?: number; granted?: number } | undefined) => ({ used: Number(k?.used ?? 0), remaining: Number(k?.remaining ?? 0), total: Number(k?.granted ?? 0) });
  return {
    listings: pick(t.listings),
    featured: pick(t.featured),
    activeCount: (res.data.packages ?? []).filter((p: any) => p?.plan?.scope !== 'BNB').length,
  } as UsageResponse;
}

const STATUS_WORD: Record<string, string> = { PUBLISHED: 'Published', DRAFT: 'Draft', UNPUBLISHED: 'Unpublished', ARCHIVED: 'Archived' };

function usagePick(u: UsageResponse | null) {
  if (!u) return null;

  const listings =
    u.listings ||
    (u.totalListings !== undefined
      ? {
          used: u.usedListings ?? 0,
          remaining: u.remainingListings ?? 0,
          total: u.totalListings ?? 0,
        }
      : null);

  const featured =
    u.featured ||
    (u.totalFeatured !== undefined
      ? {
          used: u.usedFeatured ?? 0,
          remaining: u.remainingFeatured ?? 0,
          total: u.totalFeatured ?? 0,
        }
      : null);

  return { listings, featured, activeCount: u.activeCount ?? 0 };
}

function propertyMissingFields(p: Partial<Property>): string[] {
  const missing: string[] = [];

  if (!trim(p.title)) missing.push('title');
  if (!trim(p.location)) missing.push('location');
  if (!trim(p.description)) missing.push('description');
  else if (descriptionError(trim(p.description))) missing.push(`a description of at least ${currentRules().listings.descriptionMinChars} characters`);
  if (!trim(p.county)) missing.push('county');
  if (!trim(p.constituency)) missing.push('constituency');
  if (!trim(p.ward)) missing.push('ward');

  const units = Array.isArray(p.units) ? p.units : [];
  if (!units.length) {
    missing.push('unit details');
  } else {
    // T-058 (A-46): unit type, bedrooms, bathrooms and rent rules, as the server checks them.
    const invalidUnit = units.some((u) => toNumber(u.available) < 1 || Object.keys(unitErrors(u)).length > 0);
    if (invalidUnit) missing.push('unit details that meet the listing rules (type, bedrooms, bathrooms, rent)');
  }

  const images = Array.isArray(p.images) ? p.images.filter((img) => trim(img?.url)) : [];
  if (!images.length) missing.push('at least one image');

  return missing;
}

function validatePropertyForPublish(p: Partial<Property>): PublishValidation {
  const missing = propertyMissingFields(p);
  return { ok: missing.length === 0, missing };
}

function newUnit(): Unit {
  return { ...DEFAULT_UNIT };
}

function buildCountyOptions(current: string) {
  const options = Object.keys(ADMIN).sort();
  return current && !options.includes(current) ? [current, ...options] : options;
}

function buildConstituencyOptions(county: string, current: string) {
  const options = county ? Object.keys(ADMIN[county]?.constituencies || {}).sort() : [];
  return current && !options.includes(current) ? [current, ...options] : options;
}

function buildWardOptions(county: string, constituency: string, current: string) {
  const options = county && constituency ? (ADMIN[county]?.constituencies?.[constituency]?.wards || []).filter(Boolean).sort() : [];
  return current && !options.includes(current) ? [current, ...options] : options;
}

export default function MyListingsPage() {
  const [items, setItems] = useState<Property[]>([]);
  const [total, setTotal] = useState(0);
  const [usage, setUsage] = useState<UsageResponse | null>(null);

  const [statusFilter, setStatusFilter] = useState<'All' | 'Published' | 'Unpublished' | 'Drafts' | 'Featured'>('All');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [loading, setLoading] = useState(false);

  const [editing, setEditing] = useState<Property | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editingTab, setEditingTab] = useState('basic');
  const [editErrors, setEditErrors] = useState<Record<string, string> | null>(null);
  const [imagesBusy, setImagesBusy] = useState(false);
  const [editForm, setEditForm] = useState({
    title: '',
    location: '',
    county: '',
    constituency: '',
    ward: '',
    description: '',
    featured: false,
    amenities: [] as string[],
    units: [newUnit()] as Unit[],
    images: [] as ImageItem[],
  });

  const [deleting, setDeleting] = useState<Property | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [publishTarget, setPublishTarget] = useState<Property | null>(null);
  const [publishBusy, setPublishBusy] = useState(false);

  const [unpublishTarget, setUnpublishTarget] = useState<Property | null>(null);
  const [featureTarget, setFeatureTarget] = useState<Property | null>(null);
  const [featureBusy, setFeatureBusy] = useState(false);
  const [unpublishBusy, setUnpublishBusy] = useState(false);

  const [quotaTarget, setQuotaTarget] = useState<Property | null>(null);
  const [incompleteTarget, setIncompleteTarget] = useState<{ property: Property; missing: string[] } | null>(null);

  const usageNorm = useMemo(() => usagePick(usage), [usage]);

  async function fetchUsage() {
    const u = await loadRentalUsage();
    if (u) setUsage(u);
  }

  const bnb = useBnbEnabled();
  const [leads, setLeads] = useState<Record<string, number> | null>(null);
  async function fetchLeads() {
    const r = await apiGet<{ byListing: { propertyId: string; total: number }[] }>('/properties/mine/contact-reveals', { cache: 'no-store' as any });
    setLeads(Object.fromEntries((r.ok && r.data?.byListing ? r.data.byListing : []).map((x) => [x.propertyId, x.total])));
  }

  async function fetchListings() {
    setLoading(true);
    const res = await apiGet<{ items: Property[]; total: number }>(
      '/properties/mine',
      { params: { page, limit, t: Date.now() }, cache: 'no-store' as any }
    );
    setLoading(false);

    if (!res.ok) {
      toast.error(res.error || 'Failed to load listings');
      return;
    }

    setItems(res.data?.items || []);
    setTotal(res.data?.total || 0);
  }

  useEffect(() => {
    fetchListings();
    fetchUsage();
    fetchLeads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, limit]);

  const filtered = useMemo(() => {
    let data = [...items];

    if (statusFilter !== 'All') {
      data = data.filter((p) => {
        if (statusFilter === 'Featured') return !!p.featured;
        if (statusFilter === 'Drafts') return p.status === 'DRAFT';
        if (statusFilter === 'Published') return p.status === 'PUBLISHED';
        if (statusFilter === 'Unpublished') return p.status === 'UNPUBLISHED';
        return true;
      });
    }

    return data;
  }, [items, statusFilter]);

  const pages = Math.max(1, Math.ceil(total / limit));
  const countyOptions = useMemo(() => buildCountyOptions(editForm.county), [editForm.county]);
  const constituencyOptions = useMemo(
    () => buildConstituencyOptions(editForm.county, editForm.constituency),
    [editForm.county, editForm.constituency]
  );
  const wardOptions = useMemo(
    () => buildWardOptions(editForm.county, editForm.constituency, editForm.ward),
    [editForm.county, editForm.constituency, editForm.ward]
  );

  function resetEditForm() {
    setEditForm({
      title: '',
      location: '',
      county: '',
      constituency: '',
      ward: '',
      description: '',
      featured: false,
      amenities: [],
      units: [newUnit()],
      images: [],
    });
    setEditingTab('basic');
    setEditErrors(null);
    setImagesBusy(false);
  }

  function hydrateEditForm(p: Property) {
    setEditForm({
      title: p.title || '',
      location: p.location || '',
      county: p.county || '',
      constituency: p.constituency || '',
      ward: p.ward || '',
      description: p.description || '',
      featured: !!p.featured,
      amenities: (p.amenities || []).map((a) => a.amenity?.name).filter(Boolean as any),
      units: (p.units || []).length
        ? p.units.map((u) => ({
            id: u.id,
            type: u.type || 'Apartment',
            bedrooms: toNumber(u.bedrooms, 1),
            bathrooms: toNumber(u.bathrooms, 1),
            rent: toNumber(u.rent, 0),
            available: Math.max(1, toNumber(u.available, 1)),
            count: Math.max(1, toNumber(u.count ?? u.available ?? 1, 1)),
            rented: Math.max(0, toNumber(u.rented, 0)),
            status: u.status || 'AVAILABLE',
          }))
        : [newUnit()],
      images: (p.images || []).map((img) => ({ id: img.id, url: img.url })).filter((img) => !!img.url),
    });
  }

  async function openEdit(p: Property) {
    setEditBusy(true);
    resetEditForm();
    setEditing(p);
    try {
      const res = await apiGet<Property>(`/properties/${p.id}/details`, { cache: 'no-store' as any });
      const full = res.ok && res.data?.id ? res.data : p;
      setEditing(full);
      hydrateEditForm(full);
    } catch {
      hydrateEditForm(p);
    } finally {
      setEditBusy(false);
    }
  }

  function closeEdit() {
    setEditing(null);
    resetEditForm();
    setEditBusy(false);
  }

  function updateEditField<K extends keyof typeof editForm>(key: K, value: (typeof editForm)[K]) {
    setEditForm((prev) => ({ ...prev, [key]: value }));
  }

  function updateUnit(index: number, patch: Partial<Unit>) {
    setEditForm((prev) => ({
      ...prev,
      units: prev.units.map((u, i) => (i === index ? { ...u, ...patch } : u)),
    }));
  }

  function addUnit() {
    setEditForm((prev) => ({ ...prev, units: [...prev.units, newUnit()] }));
  }

  function removeUnit(index: number) {
    setEditForm((prev) => ({
      ...prev,
      units: prev.units.length <= 1 ? [newUnit()] : prev.units.filter((_, i) => i !== index),
    }));
  }

  function toggleAmenity(name: string) {
    setEditForm((prev) => ({
      ...prev,
      amenities: prev.amenities.includes(name)
        ? prev.amenities.filter((a) => a !== name)
        : [...prev.amenities, name],
    }));
  }

  async function saveChanges() {
    if (!editing) return;

    const payload = {
      title: editForm.title.trim(),
      location: editForm.location.trim(),
      description: editForm.description.trim(),
      county: editForm.county.trim() || null,
      constituency: editForm.constituency.trim() || null,
      ward: editForm.ward.trim() || null,
      amenities: editForm.amenities,
      units: editForm.units.map((u) => ({
        type: u.type.trim(),
        bedrooms: Math.max(0, toNumber(u.bedrooms, 0)),
        bathrooms: Math.max(0, toNumber(u.bathrooms, 0)),
        rent: Math.max(0, Math.round(toNumber(u.rent, 0))),
        available: Math.max(0, toNumber(u.available, 0)),
        count: Math.max(1, toNumber(u.count ?? u.available ?? 1, 1)),
        rented: Math.max(0, toNumber(u.rented, 0)),
        status: trim(u.status) || 'AVAILABLE',
      })),
    };

    setEditBusy(true);
    const res = await apiPatch<Property>(`/properties/${editing.id}`, payload);
    setEditBusy(false);

    if (!res.ok || !res.data?.id) {
      // T-058: rule failures are shown next to the fields they concern.
      const problems = serverProblems(res.json);
      setEditErrors(problems);
      if (problems) setEditingTab(Object.keys(problems).some((k) => k.startsWith('unit:')) ? 'units' : 'basic');
      toast.error(res.error || 'Failed to save changes');
      return;
    }

    toast.success('Property updated successfully');
    closeEdit();
    fetchListings();
    fetchUsage();
  }

  async function confirmDelete() {
    if (!deleting) return;

    setDeleteBusy(true);
    const res = await apiDelete(`/properties/${deleting.id}`);
    setDeleteBusy(false);

    if (!res.ok) {
      toast.error(res.error || 'Failed to delete property');
      return;
    }

    toast.success('Property deleted');
    setDeleting(null);
    fetchListings();
    fetchUsage();
  }

  async function handlePublishClick(p: Property) {
    const validation = validatePropertyForPublish(p);
    if (!validation.ok) {
      setIncompleteTarget({ property: p, missing: validation.missing });
      return;
    }

    const latest = await loadRentalUsage();
    const nextUsage = latest ?? usage;
    if (latest) setUsage(latest);

    const norm = usagePick(nextUsage || null);
    if (!norm?.activeCount || (norm.listings?.remaining ?? 0) <= 0) {
      setQuotaTarget(p);
      return;
    }

    setPublishTarget(p);
  }

  async function confirmPublish() {
    if (!publishTarget) return;

    setPublishBusy(true);
    const res = await apiPatch<any>(`/properties/${publishTarget.id}/publish`, {});
    setPublishBusy(false);

    if (!res.ok) {
      if (res.status === 402 || res.status === 409) {
        setPublishTarget(null);
        setQuotaTarget(publishTarget);
        return;
      }
      if (res.status === 400) {
        setPublishTarget(null);
        setIncompleteTarget({ property: publishTarget, missing: (res.data as any)?.missing || propertyMissingFields(publishTarget) });
        return;
      }
      toast.error(res.error || 'Failed to publish listing');
      return;
    }

    toast.success('Listing published successfully');
    setPublishTarget(null);
    fetchListings();
    fetchUsage();
  }

  async function confirmUnpublish() {
    if (!unpublishTarget) return;

    setUnpublishBusy(true);
    const res = await apiPatch(`/properties/${unpublishTarget.id}/status`, { newStatus: 'UNPUBLISHED' });
    setUnpublishBusy(false);

    if (!res.ok) {
      toast.error(res.error || 'Failed to unpublish listing');
      return;
    }

    toast.success('Listing unpublished');
    setUnpublishTarget(null);
    fetchListings();
    fetchUsage();
  }

  // Featuring uses a featured allowance; unfeaturing does not return it (T-035, A-31).
  function toggleFeatured(p: Property) {
    setFeatureTarget(p);
  }

  async function confirmFeatureChange() {
    if (!featureTarget) return;
    const next = !featureTarget.featured;
    setFeatureBusy(true);
    const res = await apiPost(`/properties/${featureTarget.id}/${next ? 'feature' : 'unfeature'}`, {});
    setFeatureBusy(false);
    if (!res.ok) {
      if (res.status === 409) {
        toast.error('No featured allowance left. Buy or extend a package to feature this listing.');
      } else {
        toast.error((res.data as any)?.message || res.error || 'Failed to update featured status');
      }
      return;
    }
    toast.success(next ? 'Listing featured' : 'Listing no longer featured');
    setFeatureTarget(null);
    fetchListings();
    fetchUsage();
  }

  const leadsFor = (id: string) => leads?.[id] ?? 0;
  const statusPills = (p: Property) => (
    <span className="flex flex-wrap gap-1">
      <StatusPill tone={p.status === 'PUBLISHED' ? 'green' : p.status === 'UNPUBLISHED' ? 'amber' : 'grey'}>{STATUS_WORD[p.status] ?? p.status}</StatusPill>
      {p.featured ? <StatusPill tone="blue">Featured</StatusPill> : null}
    </span>
  );
  const columns: Column<Property>[] = [
    {
      key: 'listing',
      header: 'Listing',
      cell: (p) => (
        <ListingCell
          cover={p.images?.[0]?.url}
          title={p.title || '(Untitled)'}
          sub={[p.location, p.county, p.constituency, p.ward].filter(Boolean).join(', ')}
        />
      ),
    },
    {
      key: 'type',
      header: 'Type',
      cell: (p) => {
        const u = p.units?.[0];
        if (!u) return <span className="text-[#B3261E]">No unit details</span>;
        return (
          <span className="flex flex-col text-sm">
            <span>{u.type}</span>
            <span className="flex flex-wrap gap-2 text-xs text-[#5F6673]">
              {bedroomsText(u.type, u.bedrooms) ? (
                <span className="inline-flex items-center gap-1">
                  <BedDouble className="h-3.5 w-3.5" aria-hidden />
                  {bedroomsText(u.type, u.bedrooms)}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Bath className="h-3.5 w-3.5" aria-hidden />
                {u.bathrooms} bathroom{u.bathrooms === 1 ? '' : 's'}
              </span>
            </span>
          </span>
        );
      },
    },
    { key: 'status', header: 'Status', cell: statusPills },
    {
      key: 'price',
      header: 'Price',
      cell: (p) => (p.units?.[0]?.rent ? <span className="whitespace-nowrap font-semibold">{fmtKES(p.units[0].rent)} a month</span> : <span className="text-[#5F6673]">—</span>),
    },
    { key: 'leads', header: 'Leads', cell: (p) => (leads ? plural(leadsFor(p.id), 'lead') : '…') },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (p) => (
        <span className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => openEdit(p)} aria-label={`Edit ${p.title || 'listing'}`}>
            Edit
          </Button>
          <RowMenu
            label={p.title || 'listing'}
            actions={[
              p.status === 'PUBLISHED'
                ? { label: 'View on the site', href: `/rentals/${p.id}`, external: true }
                : { label: 'View on the site (published listings only)', disabled: true },
              p.status !== 'PUBLISHED' ? { label: 'Publish', onSelect: () => handlePublishClick(p) } : { label: 'Unpublish', onSelect: () => setUnpublishTarget(p) },
              { label: p.featured ? 'Stop featuring' : 'Feature', onSelect: () => toggleFeatured(p) },
              'separator',
              { label: 'Delete', destructive: true, onSelect: () => setDeleting(p) },
            ]}
          />
        </span>
      ),
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="My rentals"
        description="Homes you let by the month. Stays are managed in their own table."
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => { fetchListings(); fetchUsage(); fetchLeads(); }}>
              Refresh
            </Button>
            {bnb ? (
              <Button variant="outline" asChild>
                <Link href="/dashboard/lister/stays/new">Add a stay</Link>
              </Button>
            ) : null}
            <Button asChild>
              <Link href="/dashboard/lister/list">
                <UploadCloud className="mr-2 h-4 w-4" aria-hidden />
                Add a rental
              </Link>
            </Button>
          </>
        }
      />

      <DataTable
        caption="Your rentals"
        rows={filtered}
        columns={columns}
        rowKey={(p) => p.id}
        loading={loading}
        pageSize={limit}
        toolbarStart={<ListingTabs current="rentals" showStays={!!bnb} />}
        searchText={(p) => `${p.title || ''} ${p.location || ''}`}
        searchLabel="Search by title or location"
        filters={[
          { value: 'All', label: 'Any status' },
          { value: 'Published', label: 'Published' },
          { value: 'Drafts', label: 'Drafts' },
          { value: 'Unpublished', label: 'Unpublished' },
          { value: 'Featured', label: 'Featured' },
        ]}
        filter={statusFilter}
        onFilter={(v) => setStatusFilter(v as typeof statusFilter)}
        empty={
          items.length ? (
            <EmptyState title="No rentals match" text="Try another status or search." />
          ) : (
            <EmptyState
              title="No rentals yet"
              text="Add your first rental: it is saved as a draft until you publish it."
              action={
                <Button asChild>
                  <Link href="/dashboard/lister/list">Add a rental</Link>
                </Button>
              }
            />
          )
        }
        footer={
          <>
            <span>
              {plural(total, 'rental')}
              {usageNorm?.listings && usageNorm?.featured ? (
                <>
                  {' '}· Rental listings left: <b className="text-[#1E1E1E]">{usageNorm.listings.remaining}</b> of {usageNorm.listings.total} · Featured left:{' '}
                  <b className="text-[#1E1E1E]">{usageNorm.featured.remaining}</b> of {usageNorm.featured.total}
                </>
              ) : null}
            </span>
            <span className="flex items-center gap-2">
              <label className="flex items-center gap-1">
                <span>Per page</span>
                <select
                  aria-label="Listings per page"
                  className="h-8 rounded-lg border border-[#E8EBF0] bg-white px-2 text-sm"
                  value={limit}
                  onChange={(e) => {
                    setPage(1);
                    setLimit(Number(e.target.value));
                  }}
                >
                  <option value={10}>10</option>
                  <option value={30}>30</option>
                  <option value={50}>50</option>
                </select>
              </label>
              {pages > 1 ? (
                <>
                  <span>
                    Page {page} of {pages}
                  </span>
                  <Button type="button" size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                    Previous
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                    Next
                  </Button>
                </>
              ) : null}
            </span>
          </>
        }
      />

      <Dialog open={!!editing} onOpenChange={(v) => !v && closeEdit()}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl px-3 sm:px-6">
          <DialogHeader>
            <DialogTitle>Edit Property</DialogTitle>
            <DialogDescription>
              Update the details, units, amenities and photos. Editing a live listing keeps it live and uses no allowance.
            </DialogDescription>
          </DialogHeader>

          {!editing || editBusy ? (
            <div className="py-10 flex items-center justify-center text-[#5F6673] gap-2">
              <Loader2 className="h-5 w-5 animate-spin" /> Loading property details…
            </div>
          ) : (
            <Tabs value={editingTab} onValueChange={setEditingTab}>
              <div className="overflow-x-auto">
              <TabsList className="inline-flex min-w-full gap-1 sm:grid sm:w-full sm:grid-cols-3">
                <TabsTrigger value="basic">Basic Info</TabsTrigger>
                <TabsTrigger value="units">Unit & Amenities</TabsTrigger>
                <TabsTrigger value="images">Images</TabsTrigger>
              </TabsList>
            </div>

              <TabsContent value="basic" className="space-y-4 pt-3">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <Label>Title</Label>
                    <Input value={editForm.title} onChange={(e) => updateEditField('title', e.target.value)} />
                  </div>

                  <div>
                    <Label>Neighborhood / Estate / Locality</Label>
                    <Input value={editForm.location} onChange={(e) => updateEditField('location', e.target.value)} />
                  </div>

                  <div>
                    <Label>County</Label>
                    <select aria-label="County"
                      className="w-full border rounded px-3 py-2"
                      value={editForm.county}
                      onChange={(e) => {
                        updateEditField('county', e.target.value);
                        updateEditField('constituency', '');
                        updateEditField('ward', '');
                      }}
                    >
                      <option value="">Select county</option>
                      {countyOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>

                  <div>
                    <Label>Constituency</Label>
                    <select aria-label="Constituency"
                      className="w-full border rounded px-3 py-2"
                      value={editForm.constituency}
                      onChange={(e) => {
                        updateEditField('constituency', e.target.value);
                        updateEditField('ward', '');
                      }}
                    >
                      <option value="">Select constituency</option>
                      {constituencyOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>

                  <div>
                    <Label>Ward</Label>
                    <select aria-label="Ward" className="w-full border rounded px-3 py-2" value={editForm.ward} onChange={(e) => updateEditField('ward', e.target.value)}>
                      <option value="">Select ward</option>
                      {wardOptions.map((w) => <option key={w} value={w}>{w}</option>)}
                    </select>
                  </div>


                  <div className="md:col-span-2">
                    <Label htmlFor="edit-description">Description</Label>
                    <Textarea
                      id="edit-description"
                      value={editForm.description}
                      onChange={(e) => updateEditField('description', e.target.value)}
                      rows={5}
                      aria-invalid={!!(editErrors?.description || descriptionError(editForm.description))}
                      aria-describedby="edit-description-help"
                    />
                    <p id="edit-description-help" className={`mt-1 text-xs ${editErrors?.description || descriptionError(editForm.description) ? 'text-red-700' : 'text-[#5F6673]'}`}>
                      {editErrors?.description || descriptionError(editForm.description) || descriptionHint()}
                    </p>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="units" className="space-y-5 pt-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">Units</h3>
                    <p className="text-sm text-[#5F6673]">Update the unit rows and the amenity checklist below.</p>
                  </div>
                  <Button type="button" variant="outline" onClick={addUnit}>Add Unit Row</Button>
                </div>

                <div className="space-y-4">
                  {editForm.units.map((unit, index) => {
                    const local = unitErrors(unit);
                    const err = (f: 'type' | 'bedrooms' | 'bathrooms' | 'rent') => editErrors?.[`unit:${index}:${f}`] || local[f];
                    const errId = (f: string) => `edit-unit-${index}-${f}-error`;
                    const fieldError = (f: 'type' | 'bedrooms' | 'bathrooms' | 'rent') =>
                      err(f) ? <p id={errId(f)} className="mt-1 text-xs text-red-700">{err(f)}</p> : null;
                    const a11y = (f: 'type' | 'bedrooms' | 'bathrooms' | 'rent') => ({
                      'aria-invalid': !!err(f),
                      'aria-describedby': err(f) ? errId(f) : undefined,
                    });
                    return (
                    <div key={unit.id || index} className="rounded-xl border p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="font-medium">Unit {index + 1}</div>
                        <Button type="button" variant="outline" size="sm" onClick={() => removeUnit(index)} disabled={editForm.units.length <= 1}>
                          Remove
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                          <Label htmlFor={`edit-unit-${index}-type`}>Type</Label>
                          <select
                            id={`edit-unit-${index}-type`}
                            className="w-full border rounded px-3 py-2"
                            value={unitTypeGroup(unit.type) ? unit.type : ''}
                            onChange={(e) => updateUnit(index, { type: e.target.value, bedrooms: bedroomsForType(e.target.value, toNumber(unit.bedrooms, 0)) })}
                            {...a11y('type')}
                          >
                            {!unitTypeGroup(unit.type) && <option value="">Select type</option>}
                            {UNIT_TYPE_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
                          </select>
                          {fieldError('type')}
                        </div>
                        <div>
                          <Label htmlFor={`edit-unit-${index}-bedrooms`}>Bedrooms</Label>
                          <Input id={`edit-unit-${index}-bedrooms`} type="number" min={0} value={unit.bedrooms} onChange={(e) => updateUnit(index, { bedrooms: Number(e.target.value) })} {...a11y('bedrooms')} />
                          {fieldError('bedrooms')}
                        </div>
                        <div>
                          <Label htmlFor={`edit-unit-${index}-bathrooms`}>Bathrooms</Label>
                          <Input id={`edit-unit-${index}-bathrooms`} type="number" min={0} value={unit.bathrooms} onChange={(e) => updateUnit(index, { bathrooms: Number(e.target.value) })} {...a11y('bathrooms')} />
                          {fieldError('bathrooms')}
                        </div>
                        <div>
                          <Label htmlFor={`edit-unit-${index}-rent`}>Monthly rent (KES)</Label>
                          <Input id={`edit-unit-${index}-rent`} type="number" min={0} value={unit.rent} onChange={(e) => updateUnit(index, { rent: Number(e.target.value) })} {...a11y('rent')} />
                          {fieldError('rent')}
                        </div>
                        <div>
                          <Label>Available</Label>
                          <Input type="number" min={0} value={unit.available ?? 0} onChange={(e) => updateUnit(index, { available: Number(e.target.value) })} />
                        </div>
                        <div>
                          <Label>Total Count</Label>
                          <Input type="number" min={1} value={unit.count ?? 1} onChange={(e) => updateUnit(index, { count: Number(e.target.value) })} />
                        </div>
                        <div>
                          <Label>Rented</Label>
                          <Input type="number" min={0} value={unit.rented ?? 0} onChange={(e) => updateUnit(index, { rented: Number(e.target.value) })} />
                        </div>
                        <div>
                          <Label>Status</Label>
                          <Input value={unit.status ?? 'AVAILABLE'} onChange={(e) => updateUnit(index, { status: e.target.value })} />
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>

                <div>
                  <h3 className="font-semibold">Amenities</h3>
                  <div className="mt-3 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                    {AMENITIES.map((amenity) => {
                      const active = editForm.amenities.includes(amenity);
                      return (
                        <button
                          key={amenity}
                          type="button"
                          onClick={() => toggleAmenity(amenity)}
                          aria-pressed={active}
                          className={`rounded-lg border px-3 py-2 text-left text-sm ${active ? 'border-brand-blue bg-blue-50 text-brand-blue' : 'border-gray-200 bg-white text-gray-700'}`}
                        >
                          {amenityLabel(amenity)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="images" className="space-y-3 pt-3">
                {editing?.id ? (
                  <ImageUploader
                    propertyId={editing.id}
                    images={editForm.images}
                    onChange={(items) => updateEditField('images', items)}
                    onBusyChange={setImagesBusy}
                  />
                ) : null}
                <p className="text-xs text-[#5F6673]">
                  Image changes are saved immediately when you add or remove them. Save Changes will keep the rest of the property data in sync.
                </p>
              </TabsContent>
            </Tabs>
          )}

          <DialogFooter className="mt-4 flex-col gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={closeEdit} disabled={editBusy} className="w-full sm:w-auto">Cancel</Button>
            <Button onClick={saveChanges} disabled={editBusy || imagesBusy} className="w-full sm:w-auto bg-green-600 text-white">
              {editBusy ? 'Saving…' : imagesBusy ? 'Wait for image upload…' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete listing?</DialogTitle>
            <DialogDescription>
              <span className="block">You are about to delete <b>{deleting?.title || 'this listing'}</b>.</span>
              <span className="block mt-2">It is removed from your listings and from the site, and the allowance it uses is not returned. This cannot be undone.</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={deleteBusy}>
              {deleteBusy ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!publishTarget} onOpenChange={(v) => !v && setPublishTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish listing?</DialogTitle>
            <DialogDescription>
              You are about to publish <b>{publishTarget?.title || 'this listing'}</b>. This uses one rental listing from the package that expires soonest.
              {usageNorm?.listings ? ` Rental listings left after this: ${Math.max(0, usageNorm.listings.remaining - 1)}.` : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPublishTarget(null)} disabled={publishBusy}>Cancel</Button>
            <Button className="bg-green-600 text-white" onClick={confirmPublish} disabled={publishBusy}>
              {publishBusy ? 'Publishing…' : 'Confirm Publish'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!featureTarget} onOpenChange={(v) => !v && setFeatureTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{featureTarget?.featured ? 'Stop featuring this listing?' : 'Feature this listing?'}</DialogTitle>
            <DialogDescription>
              {featureTarget?.featured ? (
                <span className="block">The featured allowance it uses is not returned: featuring it again uses another one. The listing stays published.</span>
              ) : (
                <span className="block">Featuring uses one featured allowance from your package that expires soonest. It stays featured while that package is active.</span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFeatureTarget(null)} disabled={featureBusy}>Cancel</Button>
            <Button onClick={confirmFeatureChange} disabled={featureBusy}>
              {featureBusy ? 'Saving…' : featureTarget?.featured ? 'Stop featuring' : 'Feature listing'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!unpublishTarget} onOpenChange={(v) => !v && setUnpublishTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unpublish listing?</DialogTitle>
            <DialogDescription>
              <span className="block">You are about to unpublish <b>{trim(unpublishTarget?.title).slice(0, 60) || 'this listing'}</b>.</span>
              <span className="block mt-2">The listing allowance it uses is not returned: publishing it again uses another one{unpublishTarget?.featured ? ', and its featured allowance ends too' : ''}.</span>
              <span className="block mt-2">To change details, edit the listing instead: it stays live and uses no allowance.</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setUnpublishTarget(null)} disabled={unpublishBusy}>Cancel</Button>
            <Button
              variant="outline"
              onClick={() => {
                const t = unpublishTarget;
                setUnpublishTarget(null);
                if (t) openEdit(t);
              }}
              disabled={unpublishBusy}
            >
              Edit instead
            </Button>
            <Button className="bg-orange-600 text-white" onClick={confirmUnpublish} disabled={unpublishBusy}>
              {unpublishBusy ? 'Unpublishing…' : 'Confirm Unpublish'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!quotaTarget} onOpenChange={(v) => !v && setQuotaTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>No slots available</DialogTitle>
            <DialogDescription>
              This account does not currently have a free listing slot for <b>{quotaTarget?.title || 'this property'}</b>. Buy or extend a package from Billing, then come back and publish.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex gap-2">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>Publishing only succeeds when there is an active package and at least one remaining listing slot.</span>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setQuotaTarget(null)}>Cancel</Button>
            <Button asChild className="bg-brand-blue text-white hover:bg-black">
              <Link href="/dashboard/lister/billing">Go to Billing</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!incompleteTarget} onOpenChange={(v) => !v && setIncompleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete the listing first</DialogTitle>
            <DialogDescription>
              <span className="block"><b>{incompleteTarget?.property.title || 'This draft'}</b> cannot be published yet.</span>
              <span className="block mt-2">Missing items: {(incompleteTarget?.missing || []).join(', ')}.</span>
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 flex gap-2">
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
            <span>Open the full listing form, complete all required steps, save, then publish again.</span>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIncompleteTarget(null)}>Cancel</Button>
            <Button asChild className="bg-brand-blue text-white hover:bg-black">
              <Link href={`/dashboard/lister/list?id=${incompleteTarget?.property.id || ''}`}>Go to Listing Form</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
