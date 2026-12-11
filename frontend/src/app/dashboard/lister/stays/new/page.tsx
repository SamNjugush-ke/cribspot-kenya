'use client';
// Start a BnB stay (W4-B5): a title and the kind of stay create a draft, then the full editor opens.
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Guard from '@/components/auth/Guard';
import { apiPost } from '@/lib/api';
import { STAY_TYPE_LABEL, type StayType } from '@/lib/stays';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { FormSection, PageHeader, SideSticky } from '@/components/dashboard/blocks';

export default function NewStayPage() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [type, setType] = useState<StayType>('ENTIRE_PLACE');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // U-1: one draft per submission — a second click while the request runs, or after it succeeded, does nothing.
  const inFlight = useRef(false);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    const r = await apiPost<{ id: string }>('/host/stays', { title: title.trim(), stayType: type });
    if (r.ok && r.data?.id) {
      router.replace(`/dashboard/lister/stays/${r.data.id}?new=1`);
      return; // stay busy until the editor opens
    }
    inFlight.current = false;
    setBusy(false);
    setErr(r.status === 404 ? 'BnB Stays is not available right now.' : r.error || 'The stay was not created.');
  };
  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <Link href="/dashboard/lister/stays" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
          <ArrowLeft className="h-4 w-4" aria-hidden /> My stays
        </Link>
        <PageHeader title="Add a BnB stay" description="Start with a name. Your stay is saved as a draft; add photos, prices and dates next, and publish when it is ready." />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <FormSection id="new-stay" title="About the stay">
            <form onSubmit={create} className="space-y-4">
              <div>
                <Label htmlFor="t">Name of the stay</Label>
                <Input id="t" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="e.g. Garden cottage in Karen" required />
              </div>
              <fieldset>
                <legend className="text-sm font-medium">Type of stay</legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {(Object.keys(STAY_TYPE_LABEL) as StayType[]).map((k) => (
                    <label key={k} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${type === k ? 'border-brand-blue bg-accent' : ''}`}>
                      <input type="radio" name="type" value={k} checked={type === k} onChange={() => setType(k)} className="h-4 w-4 accent-[#004AAD]" /> {STAY_TYPE_LABEL[k]}
                    </label>
                  ))}
                </div>
              </fieldset>
              {err ? (
                <p className="text-sm text-red-700" role="alert">
                  {err}
                </p>
              ) : null}
              <Button type="submit" disabled={busy || !title.trim()}>
                {busy ? 'Creating…' : 'Continue'}
              </Button>
            </form>
          </FormSection>
          <SideSticky>
            <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="next-steps">
              <h2 id="next-steps" className="text-base font-bold text-[#00214F]">
                What happens next
              </h2>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
                <li>Add a description, photos and what the place offers.</li>
                <li>Set the price per night, any one-off fees or discounts, and the check-in times.</li>
                <li>Add the county and area, and the private address for confirmed guests.</li>
                <li>Publish when the checklist is complete.</li>
              </ol>
              <p className="mt-3 text-xs text-[#5F6673]">Nothing is public until you publish.</p>
            </section>
          </SideSticky>
        </div>
      </div>
    </Guard>
  );
}
