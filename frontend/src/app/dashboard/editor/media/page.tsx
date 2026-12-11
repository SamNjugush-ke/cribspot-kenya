'use client';
// W7i (A-65, Grid archetype): the blog media library. Search by file name; each image shows its name, size and
// type with Copy URL and Delete (asks first). Same endpoints as before (GET/DELETE /api/uploads, dir=blog).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, RefreshCw, Search, Trash2, Upload } from 'lucide-react';
import { apiDelete, apiGet } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { confirmAction } from '@/lib/feedback';
import { dayLabel } from '@/lib/format';
import { EmptyState, PageHeader } from '@/components/dashboard/blocks';

type MediaItem = {
  url: string;
  path?: string;
  filename?: string;
  size?: number;
  mime?: string;
  createdAt?: string;
};

const sizeText = (n?: number) => (!n ? null : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const typeText = (m?: string) => (m ? m.replace('image/', '').toUpperCase() : null);

export default function EditorMediaLibraryPage() {
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<MediaItem[]>([]);

  const load = async () => {
    setLoading(true);
    const res = await apiGet<{ files: MediaItem[] }>('/api/uploads', { params: { dir: 'blog', q } } as any);
    if (res.ok && res.json?.files) {
      setItems(res.json.files);
    } else {
      setItems([]);
      toast.error('Failed to load media');
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const del = async (path?: string) => {
    if (!path) return;
    if (!(await confirmAction({ title: 'Delete this file?', description: 'Posts that use it will show a missing image.', confirmLabel: 'Delete', destructive: true }))) return;
    const res = await apiDelete(`/api/uploads?path=${encodeURIComponent(path)}`);
    if (res.ok) {
      toast.success('Deleted');
      await load();
    } else {
      toast.error('Delete failed');
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Media library"
        description="Images you can use in blog posts."
        actions={
          <Button asChild>
            <Link href="/dashboard/editor/media/new">
              <Upload className="mr-2 h-4 w-4" aria-hidden /> Upload media
            </Link>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2 rounded-[18px] border border-[#E8EBF0] bg-white p-3">
        <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
          <Search className="h-4 w-4 text-[#5F6673]" aria-hidden />
          <span className="sr-only">Search by file name</span>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by file name" className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
        </label>
        <span className="text-sm text-[#5F6673]" aria-live="polite">
          {loading ? 'Loading…' : `${items.length} ${items.length === 1 ? 'image' : 'images'}`}
        </span>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden /> {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {loading && !items.length ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-56 animate-pulse rounded-[18px] bg-[#EEF1F5]" />
          ))}
        </div>
      ) : !items.length ? (
        <div className="rounded-[18px] border border-[#E8EBF0] bg-white">
          <EmptyState
            title={q ? 'No media found' : 'No images yet'}
            text={q ? 'Try another file name.' : 'Upload images to use them in posts.'}
            action={
              <Button variant="outline" asChild>
                <Link href="/dashboard/editor/media/new">Upload media</Link>
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-label="Images">
          {items.map((it) => {
            const name = it.filename || it.url.split('/').pop() || 'image';
            const meta = [sizeText(it.size), typeText(it.mime), it.createdAt ? dayLabel(it.createdAt) : null].filter(Boolean).join(' · ');
            return (
              <li key={it.url} className="flex flex-col overflow-hidden rounded-[18px] border border-[#E8EBF0] bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={it.url} alt={name} className="aspect-[4/3] w-full bg-[#EEF1F5] object-cover" loading="lazy" />
                <div className="min-w-0 flex-1 p-3">
                  <p className="truncate text-sm font-semibold" title={name}>
                    {name}
                  </p>
                  {meta ? <p className="truncate text-xs text-[#5F6673]">{meta}</p> : null}
                </div>
                <div className="flex gap-2 px-3 pb-3">
                  <Button size="sm" variant="outline" className="flex-1" onClick={() => copy(it.url)} aria-label={`Copy the link to ${name}`}>
                    <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Copy URL
                  </Button>
                  <Button size="sm" variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={() => del(it.path)} aria-label={`Delete ${name}`}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
