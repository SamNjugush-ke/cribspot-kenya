'use client';
// W7i (A-65, Table archetype): blog categories and tags. Add from the header form; rename in the row and Save;
// Delete asks first. Same endpoints and messages as before (/api/blogs/categories, /api/blogs/tags).
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Plus, Save, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { confirmAction } from '@/lib/feedback';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DataTable, EmptyState, PageHeader, StatTile, type Column } from '@/components/dashboard/blocks';

type Item = { id: string; name: string; slug: string };
const KIND = {
  category: { title: 'Categories', one: 'category', path: 'categories', text: 'Manage blog categories used for posts.' },
  tag: { title: 'Tags', one: 'tag', path: 'tags', text: 'Manage blog tags used for posts.' },
} as const;

export default function TaxonomyTable({ kind }: { kind: keyof typeof KIND }) {
  const k = KIND[kind];
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    const res = await apiGet<Item[] | null>(`/api/blogs/${k.path}/all`);
    setItems(res.json || []);
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  async function add() {
    if (!newName.trim()) return toast.error(`Enter a ${k.one} name`);
    setBusyId('new');
    const res = await apiPost<any>(`/api/blogs/${k.path}`, { name: newName.trim() });
    setBusyId(null);
    if (res.ok && res.json?.id) {
      toast.success(`${k.one[0].toUpperCase()}${k.one.slice(1)} created`);
      setNewName('');
      await load();
    } else {
      toast.error(res.json?.message || `Failed to create ${k.one}`);
    }
  }

  async function save(id: string) {
    const name = (editing[id] || '').trim();
    if (!name) return toast.error('Name required');
    setBusyId(id);
    const res = await apiPatch<any>(`/api/blogs/${k.path}/${id}`, { name });
    setBusyId(null);
    if (res.ok && res.json?.id) {
      toast.success('Saved');
      setEditing((p) => {
        const n = { ...p };
        delete n[id];
        return n;
      });
      await load();
    } else {
      toast.error(res.json?.message || 'Failed to update');
    }
  }

  async function remove(id: string) {
    if (!(await confirmAction({ title: `Delete this ${k.one}?`, confirmLabel: 'Delete', destructive: true }))) return;
    setBusyId(id);
    const res = await apiDelete<any>(`/api/blogs/${k.path}/${id}`);
    setBusyId(null);
    if (res.ok) {
      toast.success('Deleted');
      await load();
    } else {
      toast.error(res.json?.message || 'Failed to delete');
    }
  }

  const cols: Column<Item>[] = [
    {
      key: 'name',
      header: 'Name',
      cell: (c) => {
        const isEditing = typeof editing[c.id] === 'string';
        return (
          <span className="block min-w-[200px]">
            <label htmlFor={`tx-${c.id}`} className="sr-only">
              Name of {c.name}
            </label>
            <Input id={`tx-${c.id}`} value={isEditing ? editing[c.id] : c.name} onChange={(e) => setEditing((p) => ({ ...p, [c.id]: e.target.value }))} className="h-9" />
          </span>
        );
      },
    },
    { key: 'slug', header: 'Slug', cell: (c) => <span className="font-mono text-xs text-[#5F6673]">{c.slug}</span> },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (c) => {
        const changed = typeof editing[c.id] === 'string' && editing[c.id] !== c.name;
        return (
          <span className="flex justify-end gap-2">
            <Button size="sm" variant={changed ? 'default' : 'outline'} onClick={() => save(c.id)} disabled={busyId === c.id} aria-label={`Save ${c.name}`}>
              <Save className="mr-1.5 h-4 w-4" aria-hidden /> Save
            </Button>
            <Button size="sm" variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={() => remove(c.id)} disabled={busyId === c.id} aria-label={`Delete ${c.name}`}>
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden /> Delete
            </Button>
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title={k.title} description={k.text} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <DataTable
          caption={k.title}
          rows={items}
          columns={cols}
          rowKey={(c) => c.id}
          loading={loading}
          searchText={(c) => `${c.name} ${c.slug}`}
          searchLabel={`Search ${k.title.toLowerCase()}`}
          empty={<EmptyState title={`No ${k.title.toLowerCase()} yet`} text={`Add the first ${k.one} with the form.`} />}
        />
        <div className="space-y-3">
          <StatTile label={k.title} value={String(items.length)} />
          <form
            className="rounded-[18px] border border-[#E8EBF0] bg-white p-5"
            aria-labelledby="tx-add"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <h2 id="tx-add" className="text-base font-bold text-[#00214F]">
              Add a {k.one}
            </h2>
            <label htmlFor="tx-new" className="mt-3 block text-sm font-medium">
              Name
            </label>
            <Input id="tx-new" placeholder={`New ${k.one} name`} value={newName} onChange={(e) => setNewName(e.target.value)} className="mt-1" />
            <Button type="submit" className="mt-3 w-full" disabled={busyId === 'new'}>
              <Plus className="mr-2 h-4 w-4" aria-hidden /> Add
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
