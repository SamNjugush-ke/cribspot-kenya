// frontend/src/app/dashboard/editor/page.tsx
'use client';
import { dayLabel } from '@/lib/format';

import Guard from '@/components/auth/Guard';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiGet, apiPut } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { DataTable, EmptyState, PageHeader, SectionCard, SectionSkeleton, StatTile, StatusPill, TileSkeleton, type Column } from '@/components/dashboard/blocks';

type Role = 'RENTER' | 'LISTER' | 'EDITOR' | 'ADMIN' | 'SUPER_ADMIN' | 'AGENT';
type Me = { id: string; name?: string | null; role: Role };

type BlogListItem = {
  id: string;
  title: string;
  slug: string;
  excerpt?: string | null;
  coverImage?: string | null;
  published: boolean;
  publishedAt?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  authorUser?: { id: string; name: string | null };
  seoTitle?: string | null;
  seoDesc?: string | null;
  seoKeywords?: string | null;
  ogImage?: string | null;
};

type BlogListResponse = {
  items: BlogListItem[];
  pagination: { page: number; perPage: number; total: number; totalPages: number };
};

type CommentListItem = {
  id: string;
  content: string;
  isApproved: boolean;
  hiddenAt?: string | null;
  createdAt: string;
  user?: { id: string; name?: string | null; email?: string | null };
  blog?: { id: string; title: string };
};

type CommentListResponse = {
  items: CommentListItem[];
  pagination: { page: number; perPage: number; total: number; totalPages: number };
};

function fmtDate(d?: string | null) {
  if (!d) return '—';
  try {
    return dayLabel(d);
  } catch {
    return '—';
  }
}

function seoOk(b: BlogListItem) {
  const okTitle = !!(b.seoTitle && b.seoTitle.trim().length >= 5);
  const okDesc = !!(b.seoDesc && b.seoDesc.trim().length >= 30);
  return okTitle && okDesc;
}

async function fetchBlogCount(params: Record<string, string>) {
  const res = await apiGet<BlogListResponse>('/api/blogs', {
    params: { perPage: '1', page: '1', sort: 'newest', ...params },
  } as any);
  const total = res.json?.pagination?.total;
  return typeof total === 'number' ? total : 0;
}

async function fetchCommentCount(params: Record<string, string>) {
  const res = await apiGet<CommentListResponse>('/api/blogs/comments', {
    params: { perPage: '1', page: '1', ...params },
  } as any);
  const total = res.json?.pagination?.total;
  return typeof total === 'number' ? total : 0;
}

export default function EditorHome() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // counts
  const [postsTotal, setPostsTotal] = useState(0);
  const [publishedCount, setPublishedCount] = useState(0);
  const [draftCount, setDraftCount] = useState(0);

  const [pendingComments, setPendingComments] = useState(0);
  const [approvedComments, setApprovedComments] = useState(0);
  const [hiddenComments, setHiddenComments] = useState(0);

  // lists
  const [recent, setRecent] = useState<BlogListItem[]>([]);
  const [pendingList, setPendingList] = useState<CommentListItem[]>([]);

  // attention metrics (computed from recent sample)
  const [missingSeoCount, setMissingSeoCount] = useState(0);
  const [missingCoverCount, setMissingCoverCount] = useState(0);
  const [draftsNeedingWork, setDraftsNeedingWork] = useState<BlogListItem[]>([]);
  const [seoFixList, setSeoFixList] = useState<BlogListItem[]>([]);

  const canPublish = useMemo(() => {
    const r = (me?.role || '').toUpperCase();
    return r === 'EDITOR' || r === 'ADMIN' || r === 'SUPER_ADMIN';
  }, [me]);

  const togglePublish = async (b: BlogListItem) => {
    if (!canPublish) return;
    try {
      const res = await apiPut(`/api/blogs/${b.id}`, { published: !b.published });
      if (!res.ok) throw new Error('Failed');
      toast.success(b.published ? 'Moved to draft' : 'Published');
      await load();
    } catch {
      toast.error('Could not update publish status');
    }
  };

  const load = async () => {
    setLoading(true);
    setErr(null);

    try {
      const meRes = await apiGet<Me>('/api/auth/me');
      if (!meRes.json) throw new Error('Failed to load profile');
      setMe(meRes.json);

      const includeUnpublished = '1';

      const [
        total,
        published,
        draft,
        cPending,
        cApproved,
        cHidden,
        recentRes,
        pendingRes,
      ] = await Promise.all([
        fetchBlogCount({ includeUnpublished, status: 'all' }),
        fetchBlogCount({ includeUnpublished, status: 'published' }),
        fetchBlogCount({ includeUnpublished, status: 'draft' }),
        fetchCommentCount({ status: 'pending' }),
        fetchCommentCount({ status: 'approved' }),
        fetchCommentCount({ status: 'hidden' }),
        apiGet<BlogListResponse>('/api/blogs', {
          params: {
            includeUnpublished,
            perPage: '20',
            page: '1',
            sort: 'newest',
            status: 'all',
          },
        } as any),
        apiGet<CommentListResponse>('/api/blogs/comments', {
          params: { status: 'pending', perPage: '6', page: '1' },
        } as any),
      ]);

      const rec = Array.isArray(recentRes.json?.items) ? recentRes.json!.items : [];
      const pend = Array.isArray(pendingRes.json?.items) ? pendingRes.json!.items : [];

      setPostsTotal(total);
      setPublishedCount(published);
      setDraftCount(draft);

      setPendingComments(cPending);
      setApprovedComments(cApproved);
      setHiddenComments(cHidden);

      setRecent(rec);
      setPendingList(pend);

      // “Attention” computations based on recent sample (good enough for dashboard)
      const missingSeo = rec.filter((b) => !seoOk(b)).length;
      const missingCover = rec.filter((b) => !b.coverImage).length;

      setMissingSeoCount(missingSeo);
      setMissingCoverCount(missingCover);

      // Top drafts to continue writing: newest drafts first
      const drafts = rec.filter((b) => !b.published).slice(0, 5);
      setDraftsNeedingWork(drafts);

      // Top SEO fixes: prioritize published posts missing SEO, then drafts missing SEO
      const seoFix = [
        ...rec.filter((b) => b.published && !seoOk(b)),
        ...rec.filter((b) => !b.published && !seoOk(b)),
      ].slice(0, 6);
      setSeoFixList(seoFix);
    } catch (e: any) {
      setErr(e?.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const firstName = (me?.name || '').trim().split(/\s+/)[0];
  const postStatus = (b: BlogListItem) =>
    b.published ? <StatusPill tone="green">Published</StatusPill> : <StatusPill tone="grey">Draft</StatusPill>;
  const seoCell = (b: BlogListItem) =>
    seoOk(b) ? <StatusPill tone="green">Complete</StatusPill> : <StatusPill tone="amber">Add title and description</StatusPill>;
  const nextDraft = draftsNeedingWork[0];

  const columns: Column<BlogListItem>[] = [
    {
      key: 'title',
      header: 'Post',
      cell: (b) => (
        <Link href={`/dashboard/editor/blog-editor?id=${b.id}`} className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]">
          {b.title || '(Untitled)'}
        </Link>
      ),
    },
    { key: 'status', header: 'Status', cell: postStatus },
    { key: 'updated', header: 'Updated', cell: (b) => fmtDate(b.updatedAt || b.createdAt) },
    { key: 'seo', header: 'Search appearance', cell: seoCell },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      cell: (b) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link href={`/dashboard/editor/preview/${b.id}`} aria-label={`Preview ${b.title || 'post'}`}>
              Preview
            </Link>
          </Button>
          {canPublish ? (
            <Button size="sm" variant="outline" onClick={() => togglePublish(b)}>
              {b.published ? 'Unpublish' : 'Publish'}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <Guard allowed={['EDITOR', 'ADMIN', 'SUPER_ADMIN'] as any}>
      <div className="space-y-5">
        <PageHeader
          title={firstName ? `Hello, ${firstName}` : 'Editor overview'}
          description="Your posts, comments and the fixes that help them rank."
          actions={
            <>
              <Button variant="outline" asChild>
                <Link href="/dashboard/editor/media">Upload media</Link>
              </Button>
              <Button asChild>
                <Link href="/dashboard/editor/blog-editor">Write a post</Link>
              </Button>
            </>
          }
        />

        {err ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#FFD0D0] bg-[#FFF6F6] p-4 text-sm text-[#B3261E]">
            <span>We could not load your overview. Please try again.</span>
            <Button size="sm" variant="outline" onClick={load}>Try again</Button>
          </div>
        ) : null}

        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <TileSkeleton />
            <TileSkeleton />
            <TileSkeleton />
            <TileSkeleton />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Published posts" value={publishedCount} hint={`${postsTotal} in total`} href="/dashboard/editor/blogs?status=published" />
            <StatTile label="Drafts" value={draftCount} hint={draftCount ? 'Waiting to be finished' : 'Nothing in progress'} href="/dashboard/editor/blogs?status=draft" />
            <StatTile
              label="Comments to review"
              value={pendingComments}
              hint={pendingComments ? `${approvedComments} approved · ${hiddenComments} hidden` : 'All caught up'}
              href="/dashboard/editor/comments"
            />
            <StatTile
              label="Posts missing search basics"
              value={missingSeoCount}
              hint={missingCoverCount ? `${missingCoverCount} without a cover image (latest 20 posts)` : 'Checked on your latest 20 posts'}
              href="/dashboard/editor/blogs"
            />
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <SectionCard title="Recent posts" id="editor-recent" href="/dashboard/editor/blogs" linkLabel="All posts">
            {loading ? (
              <SectionSkeleton lines={4} />
            ) : recent.length === 0 ? (
              <EmptyState title="No posts yet" text="Write your first post to see it here." action={<Button asChild><Link href="/dashboard/editor/blog-editor">Write a post</Link></Button>} />
            ) : (
              <DataTable
                caption="Your most recent posts"
                rows={recent}
                columns={columns}
                rowKey={(b) => b.id}
                searchText={(b) => `${b.title || ""} ${b.slug || ""}`}
                searchLabel="Find a recent post"
                pageSize={8}
              />
            )}
          </SectionCard>

          <div className="flex min-w-0 flex-col gap-5">
            <SectionCard title="Continue writing" id="editor-continue" href="/dashboard/editor/blogs?status=draft" linkLabel="All drafts">
              {loading ? (
                <SectionSkeleton lines={2} />
              ) : nextDraft ? (
                <div className="flex flex-col gap-2">
                  <strong className="text-[#00214F]">{nextDraft.title || '(Untitled)'}</strong>
                  <span className="text-sm text-[#5F6673]">Draft, last edited {fmtDate(nextDraft.updatedAt || nextDraft.createdAt)}</span>
                  <Button asChild className="self-start">
                    <Link href={`/dashboard/editor/blog-editor?id=${nextDraft.id}`}>Open the draft</Link>
                  </Button>
                  {draftsNeedingWork.length > 1 ? (
                    <ul className="mt-2 space-y-1 text-sm">
                      {draftsNeedingWork.slice(1).map((b) => (
                        <li key={b.id}>
                          <Link href={`/dashboard/editor/blog-editor?id=${b.id}`} className="dash-focus rounded text-[#004AAD] hover:text-[#003a8a]">
                            {b.title || '(Untitled)'}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-[#5F6673]">No drafts in progress.</p>
              )}
            </SectionCard>

            <SectionCard title="Search appearance fixes" id="editor-seo">
              {loading ? (
                <SectionSkeleton lines={2} />
              ) : seoFixList.length === 0 ? (
                <p className="text-sm text-[#5F6673]">Your latest posts have a search title and description.</p>
              ) : (
                <ul className="divide-y divide-[#E8EBF0]">
                  {seoFixList.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{b.title || '(Untitled)'}</p>
                        <p className="text-xs text-[#5F6673]">
                          {b.published ? 'Published' : 'Draft'}
                          {!b.coverImage ? ' · no cover image' : ''}
                        </p>
                      </div>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/dashboard/editor/blog-editor?id=${b.id}`} aria-label={`Fix ${b.title || 'post'}`}>
                          Fix
                        </Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard title="Comments" id="editor-comments" href="/dashboard/editor/comments" linkLabel="See all comments">
              {loading ? (
                <SectionSkeleton lines={2} />
              ) : pendingList.length === 0 ? (
                <p className="text-sm text-[#5F6673]">No comments are waiting for review.</p>
              ) : (
                <ul className="divide-y divide-[#E8EBF0]">
                  {pendingList.map((c) => (
                    <li key={c.id} className="py-2.5">
                      <p className="line-clamp-2 text-sm">{c.content}</p>
                      <p className="mt-1 text-xs text-[#5F6673]">
                        {c.user?.name || 'A reader'} · {c.blog?.title || '—'} · {fmtDate(c.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <Link href="/blog" className="dash-focus self-start rounded text-sm font-bold text-[#004AAD] hover:text-[#003a8a]">
              View the public blog
            </Link>
          </div>
        </div>
      </div>
    </Guard>
  );
}
