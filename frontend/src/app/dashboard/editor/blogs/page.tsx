'use client';
import { dayLabel } from '@/lib/format';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiDelete, apiGet, apiPost, apiPut, API_BASE } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { RefreshCw, X, ShieldAlert, Shapes, Search, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { DataTable, EmptyState, PageHeader, StatusPill, type Column } from '@/components/dashboard/blocks';
import { RowMenu, type RowAction } from '@/components/host/ListingTabs';
import { confirmAction } from "@/lib/feedback";

type Role = 'RENTER' | 'LISTER' | 'EDITOR' | 'ADMIN' | 'SUPER_ADMIN' | 'AGENT';

type Me = {
  id: string;
  name?: string | null;
  role: Role;
};

type BlogListItem = {
  id: string;
  title: string;
  slug: string;
  excerpt?: string | null;
  coverImage?: string | null;
  published: boolean;
  publishedAt?: string | null;
  authorUser?: { id: string; name: string | null };

  seoTitle?: string | null;
  seoDesc?: string | null;
  seoKeywords?: string | null;
  canonicalUrl?: string | null;
  ogImage?: string | null;

  deletedAt?: string | null;
};

type BlogListResponse = {
  items: BlogListItem[];
  pagination: { page: number; perPage: number; total: number; totalPages: number };
};

type SelectItem = { id: string; name: string };

function fmtDate(d?: string | null) {
  if (!d) return '—';
  try {
    return dayLabel(d);
  } catch {
    return '—';
  }
}

function resolveUrl(u?: string | null) {
  if (!u) return '';
  if (u.startsWith('http')) return u;
  return `${API_BASE}${u}`;
}

function normalizeRole(r: any): Role | '' {
  return typeof r === 'string' ? (r.toUpperCase() as any) : '';
}

function hasSeo(b: BlogListItem) {
  const okTitle = !!(b.seoTitle && b.seoTitle.trim().length >= 5);
  const okDesc = !!(b.seoDesc && b.seoDesc.trim().length >= 30);
  return okTitle && okDesc;
}

export default function BlogListPage() {
  const router = useRouter();
  const sp = useSearchParams();

  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<BlogListItem[]>([]);
  const [pagination, setPagination] = useState<BlogListResponse['pagination']>({
    page: 1,
    perPage: 25,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // URL state
  const q = sp.get('q') || '';
  const status = (sp.get('status') || 'all') as 'all' | 'published' | 'draft' | 'trash';
  const seo = (sp.get('seo') || 'all') as 'all' | 'complete' | 'missing';
  const categoryId = sp.get('categoryId') || '';
  const page = Math.max(parseInt(sp.get('page') || '1', 10) || 1, 1);

  // category dropdown
  const [catOpen, setCatOpen] = useState(false);
  const [catQuery, setCatQuery] = useState('');
  const [catOptions, setCatOptions] = useState<SelectItem[]>([]);
  const [catLoading, setCatLoading] = useState(false);

  const canSeeDrafts = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === 'EDITOR' || r === 'ADMIN' || r === 'SUPER_ADMIN';
  }, [me]);

  const canPublish = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === 'EDITOR' || r === 'ADMIN' || r === 'SUPER_ADMIN';
  }, [me]);

  const canModerateTrash = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === 'ADMIN' || r === 'SUPER_ADMIN';
  }, [me]);

  const setQuery = (next: Record<string, string | number | undefined | null>) => {
    const params = new URLSearchParams(sp.toString());
    Object.entries(next).forEach(([k, v]) => {
      if (v === undefined || v === null || v === '') params.delete(k);
      else params.set(k, String(v));
    });
    router.push(`/dashboard/editor/blogs?${params.toString()}`);
  };

  const clearFilters = () => {
    router.push('/dashboard/editor/blogs');
  };

  const loadCategories = async (query: string) => {
    setCatLoading(true);
    try {
      const trimmed = (query || '').trim();
      const endpoint = trimmed
        ? `/api/blogs/categories?q=${encodeURIComponent(trimmed)}`
        : `/api/blogs/categories/all`;

      const res = await apiGet<SelectItem[] | null>(endpoint);
      setCatOptions(res.json || []);
    } finally {
      setCatLoading(false);
    }
  };

  const load = async () => {
    setLoading(true);
    setErr(null);

    try {
      const meRes = await apiGet<Me>('/api/auth/me');
      if (!meRes.json) throw new Error('Failed to load profile');
      const role = normalizeRole(meRes.json.role) as Role;
      setMe({ ...meRes.json, role });

      // listBlogs supports: search, page, perPage, sort, status, categoryId, includeUnpublished
  const params: Record<string, string> = {
    page: String(page),
    perPage: '25',
    sort: 'newest',
    search: q,
  };

  // Only send status when it’s a real backend filter
  if (status && status !== 'all') {
    params.status = status; // published | draft | trash
  }


      if (categoryId) params.categoryId = categoryId;

      if (role === 'EDITOR' || role === 'ADMIN' || role === 'SUPER_ADMIN') {
        params.includeUnpublished = '1';
      }

      const res = await apiGet<BlogListResponse>('/api/blogs', { params } as any);
      const list = Array.isArray(res.json?.items) ? res.json!.items : [];

      // SEO filter client-side
      const filtered =
        seo === 'all'
          ? list
          : seo === 'complete'
          ? list.filter(hasSeo)
          : list.filter((b) => !hasSeo(b));

      setItems(filtered);
      setPagination(res.json?.pagination || { page: 1, perPage: 25, total: 0, totalPages: 1 });
    } catch (e: any) {
      setItems([]);
      setErr(e?.message || 'Failed to load blogs');
      setPagination({ page: 1, perPage: 25, total: 0, totalPages: 1 });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, status, seo, categoryId, page]);

  useEffect(() => {
    if (!catOpen) return;
    const t = setTimeout(() => void loadCategories(catQuery), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catOpen, catQuery]);

  const onDuplicate = async (id: string) => {
    setBusyId(id);
    try {
      const res = await apiPost(`/api/blogs/${id}/duplicate`, {});
      if (!res.ok) throw new Error('Duplicate failed');
      toast.success('Duplicated (draft copy created)');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to duplicate');
    } finally {
      setBusyId(null);
    }
  };

  const onTogglePublish = async (b: BlogListItem) => {
    if (!canPublish) return;
    if (b.deletedAt) return;

    setBusyId(b.id);
    try {
      const res = await apiPut(`/api/blogs/${b.id}`, { published: !b.published });
      if (!res.ok) throw new Error('Update failed');
      toast.success(b.published ? 'Moved to draft' : 'Published');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update');
    } finally {
      setBusyId(null);
    }
  };

  const onTrash = async (b: BlogListItem) => {
    if (!canModerateTrash) return;

    const ok = await confirmAction({ title: 'Move this post to Trash?', description: 'It will be unpublished. You can restore it from Trash.', confirmLabel: 'Move to Trash', destructive: true });
    if (!ok) return;

    setBusyId(b.id);
    try {
      const res = await apiPost(`/api/blogs/${b.id}/trash`, {});
      if (!res.ok) throw new Error('Trash failed');
      toast.success('Moved to Trash');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to trash');
    } finally {
      setBusyId(null);
    }
  };

  const onRestore = async (b: BlogListItem) => {
    if (!canModerateTrash) return;

    setBusyId(b.id);
    try {
      const res = await apiPost(`/api/blogs/${b.id}/restore`, {});
      if (!res.ok) throw new Error('Restore failed');
      toast.success('Restored');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to restore');
    } finally {
      setBusyId(null);
    }
  };

  const onHardDelete = async (b: BlogListItem) => {
    if (!canModerateTrash) return;

    const ok = await confirmAction({ title: 'Delete this post permanently?', description: 'This cannot be undone.', confirmLabel: 'Delete permanently', destructive: true });
    if (!ok) return;

    setBusyId(b.id);
    try {
      const res = await apiDelete(`/api/blogs/${b.id}?hard=1`);
      if (!res.ok) throw new Error('Delete failed');
      toast.success('Deleted permanently');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to delete');
    } finally {
      setBusyId(null);
    }
  };

  const filtersActive = !!(q || categoryId || (status && status !== 'all') || (seo && seo !== 'all'));

  const statusOf = (b: BlogListItem) => (b.deletedAt ? 'Trash' : b.published ? 'Published' : 'Draft');
  const cols: Column<BlogListItem>[] = [
    {
      key: 'post',
      header: 'Post',
      cell: (b) => (
        <span className="flex min-w-[240px] items-center gap-3">
          {b.coverImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={resolveUrl(b.coverImage)} alt="" className="h-11 w-16 shrink-0 rounded-lg object-cover" />
          ) : (
            <span className="h-11 w-16 shrink-0 rounded-lg bg-[#EEF1F5]" aria-hidden />
          )}
          <span className="min-w-0">
            {b.deletedAt ? (
              <span className="block truncate font-semibold">{b.title}</span>
            ) : (
              <Link href={`/dashboard/editor/blog-editor?id=${b.id}`} className="block truncate font-semibold hover:text-[#004AAD] hover:underline">
                {b.title}
              </Link>
            )}
            <span className="block truncate text-xs text-[#5F6673]">
              {b.authorUser?.name ? `By ${b.authorUser.name}` : '—'} · {b.slug || '—'}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (b) => <StatusPill tone={b.deletedAt ? 'grey' : b.published ? 'green' : 'amber'}>{statusOf(b)}</StatusPill>,
    },
    {
      key: 'seo',
      header: 'Search appearance',
      cell: (b) =>
        hasSeo(b) ? (
          <StatusPill tone="blue">Complete</StatusPill>
        ) : (
          <span title="Add a search title (5+ characters) and description (30+ characters)">
            <StatusPill tone="red">Missing</StatusPill>
          </span>
        ),
    },
    { key: 'date', header: 'Published', cell: (b) => <span className="whitespace-nowrap">{b.published ? fmtDate(b.publishedAt) : '—'}</span> },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (b) => {
        const busy = busyId === b.id;
        const trashed = !!b.deletedAt;
        const acts: (RowAction | 'separator')[] = [{ label: 'Preview', href: `/dashboard/editor/preview/${b.id}` }];
        if (!trashed) {
          if (canPublish) acts.push({ label: b.published ? 'Unpublish (move to draft)' : 'Publish', onSelect: () => onTogglePublish(b), disabled: busy });
          acts.push({ label: 'Duplicate (creates a draft copy)', onSelect: () => onDuplicate(b.id), disabled: busy });
          if (canModerateTrash) acts.push('separator', { label: 'Move to Trash', onSelect: () => onTrash(b), destructive: true, disabled: busy });
        } else if (canModerateTrash) {
          acts.push({ label: 'Restore', onSelect: () => onRestore(b), disabled: busy }, 'separator', { label: 'Delete permanently', onSelect: () => onHardDelete(b), destructive: true, disabled: busy });
        }
        return (
          <span className="flex items-center justify-end gap-2">
            {busy ? <RefreshCw className="h-4 w-4 animate-spin text-[#5F6673]" aria-label="Working" /> : null}
            {!trashed ? (
              <Button size="sm" variant="outline" asChild>
                <Link href={`/dashboard/editor/blog-editor?id=${b.id}`} aria-label={`Edit ${b.title}`}>
                  Edit
                </Link>
              </Button>
            ) : null}
            <RowMenu label={`More actions for ${b.title}`} actions={acts} />
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Posts"
        description="Property advice articles: drafts, publishing, categories, search appearance and Trash."
        actions={
          <>
            <Button variant="outline" onClick={load}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden />
              Refresh
            </Button>
            <Button onClick={() => router.push('/dashboard/editor/blog-editor')}>
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              New post
            </Button>
          </>
        }
      />

      {err && <p className="rounded-xl bg-[#FDECEC] px-4 py-3 text-sm text-[#B3261E]">{err}</p>}
      {!canSeeDrafts && me ? (
        <p className="flex items-center gap-2 text-xs text-[#5F6673]">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
          Drafts and Trash may be hidden by your permissions.
        </p>
      ) : null}

      <DataTable
        caption="Posts"
        rows={items}
        columns={cols}
        rowKey={(b) => b.id}
        loading={loading}
        filterLabel="Post status"
        filters={[
          { value: 'all', label: 'All' },
          { value: 'published', label: 'Published' },
          { value: 'draft', label: 'Drafts' },
          { value: 'trash', label: 'Trash' },
        ]}
        filter={status}
        onFilter={(v) => setQuery({ status: v === 'all' ? '' : v, page: 1 })}
        toolbarStart={
          <div className="flex w-full flex-wrap items-center gap-2">
            <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
              <Search className="h-4 w-4 text-[#5F6673]" aria-hidden />
              <span className="sr-only">Search posts</span>
              <Input value={q} onChange={(e) => setQuery({ q: e.target.value, page: 1 })} placeholder="Search title, excerpt or content" className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
            </label>
            <select aria-label="Filter by search appearance" value={seo} onChange={(e) => setQuery({ seo: e.target.value, page: 1 })} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
              <option value="all">Search appearance: all</option>
              <option value="complete">Complete</option>
              <option value="missing">Missing</option>
            </select>
            <div className="relative">
              <button type="button" onClick={() => setCatOpen((v) => !v)} aria-expanded={catOpen} className="dash-focus flex h-9 items-center gap-2 rounded-lg border border-input bg-white px-3 text-sm">
                <Shapes className="h-4 w-4 text-[#5F6673]" aria-hidden />
                Category: {categoryId ? 'selected' : 'any'}
              </button>
              {catOpen && (
                <div className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-[#E8EBF0] bg-white p-2 shadow-lg">
                  <label htmlFor="cat-filter" className="sr-only">
                    Type to filter categories
                  </label>
                  <Input id="cat-filter" value={catQuery} onChange={(e) => setCatQuery(e.target.value)} placeholder="Type to filter categories…" />
                  <div className="mt-2 max-h-56 overflow-auto">
                    <button
                      type="button"
                      className="w-full rounded px-2 py-2 text-left text-sm hover:bg-[#F6F8FB]"
                      onClick={() => {
                        setQuery({ categoryId: '', page: 1 });
                        setCatOpen(false);
                        setCatQuery('');
                      }}
                    >
                      All categories
                    </button>
                    {catLoading ? (
                      <div className="px-2 py-2 text-sm text-[#5F6673]">Loading…</div>
                    ) : (
                      catOptions.map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          className="w-full rounded px-2 py-2 text-left text-sm hover:bg-[#F6F8FB]"
                          onClick={() => {
                            setQuery({ categoryId: c.id, page: 1 });
                            setCatOpen(false);
                            setCatQuery('');
                          }}
                        >
                          {c.name}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            {filtersActive && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                <X className="mr-1 h-3.5 w-3.5" aria-hidden />
                Clear filters
              </Button>
            )}
          </div>
        }
        empty={<EmptyState title="No posts found" text={filtersActive ? 'Try other filters.' : 'Write your first post.'} />}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span>
              {pagination.total ? `${pagination.total} posts · ` : ''}Page {pagination.page} of {pagination.totalPages}
            </span>
            <span className="flex gap-2">
              <Button variant="outline" size="sm" disabled={pagination.page <= 1} onClick={() => setQuery({ page: pagination.page - 1 })}>
                <ChevronLeft className="mr-1 h-4 w-4" aria-hidden /> Previous
              </Button>
              <Button variant="outline" size="sm" disabled={pagination.page >= pagination.totalPages} onClick={() => setQuery({ page: pagination.page + 1 })}>
                Next <ChevronRight className="ml-1 h-4 w-4" aria-hidden />
              </Button>
            </span>
          </div>
        }
      />
    </div>
  );
}