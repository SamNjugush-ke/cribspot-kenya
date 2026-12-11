'use client';
import { dateTimeLabel } from '@/lib/format';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet, apiDelete, API_BASE } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { confirmAction } from "@/lib/feedback";
import { DataTable, EmptyState, KeyValue, PageHeader, SidePanel, StatusPill, type Column } from '@/components/dashboard/blocks';

type Role = 'RENTER' | 'LISTER' | 'EDITOR' | 'ADMIN' | 'SUPER_ADMIN';

type Me = { id: string; role: Role };

type CommentItem = {
  id: string;
  content: string;
  createdAt: string;
  isApproved?: boolean;
  hiddenAt?: string | null;
  user?: { id: string; name: string; email?: string | null } | null;
  blog?: { id: string; title: string } | null;
  blogId?: string;
  userId?: string;
};

type ListResponse = {
  items: CommentItem[];
  pagination: { page: number; perPage: number; total: number; totalPages: number };
};

const normalizeRole = (r: any) => (typeof r === 'string' ? r.toUpperCase() : '');

function getToken() {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem('rk_token') || '';
}

async function apiPatch<T>(path: string, body: any): Promise<{ ok: boolean; json: T | null }> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });

  let json: any = null;
  try {
    json = await res.json();
  } catch {}
  return { ok: res.ok, json };
}

function statusLabel(c: CommentItem): { text: string; tone: 'grey' | 'green' | 'amber' } {
  if (c.hiddenAt) return { text: 'Hidden', tone: 'grey' };
  if (c.isApproved) return { text: 'Approved', tone: 'green' };
  return { text: 'Pending', tone: 'amber' };
}

export default function EditorCommentsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [meLoading, setMeLoading] = useState(true);

  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<CommentItem[]>([]);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [status, setStatus] = useState<'pending' | 'approved' | 'hidden' | 'all'>('pending');
  const [q, setQ] = useState('');
  const [blogId, setBlogId] = useState('');

  const [openId, setOpenId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const isAdmin = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === 'ADMIN' || r === 'SUPER_ADMIN';
  }, [me]);

  const canModerate = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === 'EDITOR' || r === 'ADMIN' || r === 'SUPER_ADMIN';
  }, [me]);

  const loadMe = async () => {
    const res = await apiGet<Me | null>('/api/auth/me');
    setMeLoading(false);
    // U-29: GET /auth/me answers { user: {...} }; the role was read from the wrong level, so editors were refused.
    const u = res.ok && res.json ? ((res.json as any).user ?? res.json) : null;
    if (u) {
      setMe({ ...u, role: normalizeRole(u.role) as Role });
    } else {
      setMe(null);
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiGet<ListResponse | null>('/api/blogs/comments', {
        params: {
          status,
          q: q.trim() || undefined,
          blogId: blogId.trim() || undefined,
          page: String(page),
          perPage: String(perPage),
        },
      } as any);

      if (!res.ok || !res.json) {
        throw new Error((res as any)?.json?.message || 'Failed to load comments');
      }

      setItems(res.json.items || []);
      setTotalPages(res.json.pagination?.totalPages || 1);
      setTotal(res.json.pagination?.total || 0);
      setSelectedIds([]); // reset selection after load
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load comments');
      setItems([]);
      setTotalPages(1);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMe();
  }, []);

  // Load when filters change (debounced for q)
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      void load();
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, q, blogId, perPage]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAllOnPage = () => {
    setSelectedIds(items.map((x) => x.id));
  };

  const clearSelection = () => setSelectedIds([]);

  const updateOne = async (commentId: string, payload: { isApproved?: boolean; hidden?: boolean }) => {
    const res = await apiPatch<CommentItem>(`/api/blogs/comments/${commentId}`, payload);
    if (!res.ok) throw new Error((res.json as any)?.message || 'Update failed');
  };

  const deleteOne = async (commentId: string) => {
    const res = await apiDelete(`/api/blogs/comments/${commentId}`);
    if (!res.ok) throw new Error((res as any)?.json?.message || 'Delete failed');
  };

  const actApprove = async (id: string) => {
    try {
      await updateOne(id, { isApproved: true, hidden: false });
      toast.success('Approved');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Approve failed');
    }
  };

  const actHide = async (id: string) => {
    try {
      await updateOne(id, { hidden: true });
      toast.success('Hidden');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Hide failed');
    }
  };

  const actUnhide = async (id: string) => {
    try {
      await updateOne(id, { hidden: false });
      toast.success('Unhidden');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Unhide failed');
    }
  };

  const actDelete = async (id: string) => {
    if (!isAdmin) return;
    if (!await confirmAction({ title: 'Delete this comment permanently?', description: 'This cannot be undone.', confirmLabel: 'Delete', destructive: true })) return;
    try {
      await deleteOne(id);
      toast.success('Deleted');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Delete failed');
    }
  };

  const bulkUpdate = async (payload: { isApproved?: boolean; hidden?: boolean }) => {
    if (selectedIds.length === 0) return toast.message('No comments selected');
    try {
      await Promise.all(selectedIds.map((id) => updateOne(id, payload)));
      toast.success('Bulk action complete');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Bulk action failed');
    }
  };

  if (meLoading) return <div className="p-6 text-sm text-[#5F6673]" aria-busy="true">Loading…</div>;
  if (!canModerate) {
    return (
      <div className="space-y-5">
        <PageHeader title="Comments" />
        <p className="rounded-xl bg-[#FDECEC] p-4 text-sm text-[#B3261E]">You do not have permission to moderate comments.</p>
      </div>
    );
  }

  const blogOf = (c: CommentItem) => c.blog || { id: c.blogId || '', title: '(Unknown blog)' };
  const userOf = (c: CommentItem) => c.user || { id: c.userId || '', name: '(Unknown user)', email: null };
  const open = items.find((x) => x.id === openId) || null;

  const rowActions = (c: CommentItem) => (
    <>
      {!c.isApproved && !c.hiddenAt && (
        <Button size="sm" onClick={() => void actApprove(c.id)}>
          Approve
        </Button>
      )}
      {!c.hiddenAt ? (
        <Button size="sm" variant="outline" onClick={() => void actHide(c.id)}>
          Hide
        </Button>
      ) : (
        <Button size="sm" variant="outline" onClick={() => void actUnhide(c.id)}>
          Unhide
        </Button>
      )}
    </>
  );

  const cols: Column<CommentItem>[] = [
    {
      key: 'sel',
      header: 'Select',
      srOnlyHeader: true,
      cell: (c) => (
        <input type="checkbox" checked={selectedIds.includes(c.id)} onChange={() => toggleSelect(c.id)} className="h-4 w-4 accent-[#004AAD]" aria-label={`Select the comment by ${userOf(c).name}`} />
      ),
    },
    {
      key: 'comment',
      header: 'Comment',
      cell: (c) => (
        <span className="block min-w-[220px] max-w-[420px] whitespace-normal">
          <span className="line-clamp-2 text-sm">{c.content}</span>
          <span className="block truncate text-xs text-[#5F6673]">
            {userOf(c).name}
            {userOf(c).email ? ` · ${userOf(c).email}` : ''}
          </span>
        </span>
      ),
    },
    { key: 'post', header: 'Post', cell: (c) => <span className="block max-w-[220px] truncate">{blogOf(c).title}</span> },
    { key: 'status', header: 'Status', cell: (c) => <StatusPill tone={statusLabel(c).tone}>{statusLabel(c).text}</StatusPill> },
    { key: 'date', header: 'Date', cell: (c) => <span className="whitespace-nowrap">{dateTimeLabel(c.createdAt)}</span> },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (c) => (
        <span className="flex items-center justify-end gap-2">
          {rowActions(c)}
          <Button size="sm" variant="outline" onClick={() => setOpenId(c.id)} aria-label={`View the comment by ${userOf(c).name}`}>
            View
          </Button>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Comments"
        description="Moderate pending comments, approve them for public display, or hide or remove problematic ones."
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </Button>
        }
      />

      <div className={open ? 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]' : ''}>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-[#E8EBF0] bg-white px-4 py-3 text-sm" aria-label="Bulk actions" role="group">
            <span className="text-[#5F6673]">
              Selected <strong className="text-[#1E1E1E]">{selectedIds.length}</strong> of {items.length} on this page
            </span>
            <span className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={selectAllOnPage} disabled={items.length === 0}>
                Select page
              </Button>
              <Button variant="outline" size="sm" onClick={clearSelection} disabled={selectedIds.length === 0}>
                Clear
              </Button>
              <Button size="sm" onClick={() => void bulkUpdate({ isApproved: true, hidden: false })} disabled={selectedIds.length === 0}>
                Bulk approve
              </Button>
              <Button variant="outline" size="sm" onClick={() => void bulkUpdate({ hidden: true })} disabled={selectedIds.length === 0}>
                Bulk hide
              </Button>
              <Button variant="outline" size="sm" onClick={() => void bulkUpdate({ hidden: false })} disabled={selectedIds.length === 0}>
                Bulk unhide
              </Button>
            </span>
          </div>

          <DataTable
            caption="Comments"
            rows={items}
            columns={cols}
            rowKey={(c) => c.id}
            loading={loading}
            pageSize={Math.max(perPage, 100)}
            filterLabel="Comment status"
            filters={[
              { value: 'pending', label: 'Pending' },
              { value: 'approved', label: 'Approved' },
              { value: 'hidden', label: 'Hidden' },
              { value: 'all', label: 'All' },
            ]}
            filter={status}
            onFilter={(v) => setStatus(v as 'pending' | 'approved' | 'hidden' | 'all')}
            toolbarStart={
              <div className="flex w-full flex-wrap items-center gap-2">
                <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
                  <span className="sr-only">Search comments</span>
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Comment, user or post title" className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
                </label>
                <label htmlFor="cm-blog" className="sr-only">
                  Post id (optional)
                </label>
                <Input id="cm-blog" value={blogId} onChange={(e) => setBlogId(e.target.value)} placeholder="Post id (optional)" className="h-9 w-44" />
              </div>
            }
            empty={<EmptyState title="No comments found for your filters" />}
            footer={
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <span>
                  Total {total} · page {page} of {totalPages}
                </span>
                <span className="flex items-center gap-2">
                  <label htmlFor="cm-per" className="text-xs">
                    Per page
                  </label>
                  <select id="cm-per" className="h-9 rounded-lg border border-input bg-white px-2 text-sm" value={perPage} onChange={(e) => setPerPage(parseInt(e.target.value, 10))}>
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                  <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
                    Previous
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>
                    Next
                  </Button>
                </span>
              </div>
            }
          />
        </div>

        {open ? (
          <SidePanel title="Comment" onClose={() => setOpenId(null)}>
            <KeyValue
              rows={[
                ['By', `${userOf(open).name}${userOf(open).email ? ` (${userOf(open).email})` : ''}`],
                ['Post', blogOf(open).title],
                ['Date', dateTimeLabel(open.createdAt)],
                ['Status', statusLabel(open).text],
              ]}
            />
            <p className="whitespace-pre-wrap rounded-xl bg-[#F6F8FB] p-3 text-sm">{open.content}</p>
            <div className="flex flex-wrap gap-2">{rowActions(open)}</div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" asChild>
                <Link href={`/blog/${blogOf(open).id}`} target="_blank">
                  View blog
                </Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/dashboard/editor/blog-editor?id=${blogOf(open).id}`}>Open editor</Link>
              </Button>
              {isAdmin && (
                <Button size="sm" variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={() => void actDelete(open.id)}>
                  Delete
                </Button>
              )}
            </div>
          </SidePanel>
        ) : null}
      </div>
    </div>
  );
}
