'use client';
// frontend/src/app/dashboard/lister/payment-methods/page.tsx — how guests pay the host (W4-B5, §17.3): M-PESA
// Paybill, Till, Send Money or bank transfer. CribSpot never handles the money: a copy of the active methods
// is shown to a guest only on their own booking, once the host accepts. Bank account numbers are stored
// encrypted. Changes never alter bookings already accepted (they keep the copy taken at acceptance).
import { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import Guard from '@/components/auth/Guard';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/api';
import { confirmAction, notify } from '@/lib/feedback';
import { useBnbEnabled } from '@/lib/hostStays';
import { METHOD_LABEL, type PaymentMethodView } from '@/lib/reservations';
import { Button } from '@/components/ui/button';
import { EmptyState, FormSection, PageHeader, SectionCard, SettingsLayout, StatusPill } from '@/components/dashboard/blocks';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type Type = PaymentMethodView['type'];
const FIELDS: Record<Type, { key: keyof PaymentMethodView; label: string; hint?: string; numeric?: boolean }[]> = {
  MPESA_PAYBILL: [
    { key: 'businessNumber', label: 'Paybill business number', numeric: true },
    { key: 'accountReference', label: 'Account number guests enter', hint: 'For example your name or the stay name.' },
  ],
  MPESA_TILL: [{ key: 'tillNumber', label: 'Till number', numeric: true }],
  MPESA_SEND_MONEY: [
    { key: 'phoneNumber', label: 'M-PESA phone number', hint: 'For example 0712 345 678.' },
    { key: 'accountName', label: 'Name registered on M-PESA' },
  ],
  BANK_TRANSFER: [
    { key: 'bankName', label: 'Bank' },
    { key: 'bankBranch', label: 'Branch (optional)' },
    { key: 'accountName', label: 'Account name' },
    { key: 'bankAccountNumber', label: 'Account number', hint: 'Stored encrypted.' },
  ],
};
type Form = { id?: string; type: Type; label: string; instructions: string; isActive: boolean; values: Record<string, string> };
const empty = (type: Type = 'MPESA_TILL'): Form => ({ type, label: '', instructions: '', isActive: true, values: {} });

export default function PaymentMethodsPage() {
  const bnb = useBnbEnabled();
  const [items, setItems] = useState<PaymentMethodView[] | null>(null);
  const [form, setForm] = useState<Form>(empty());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    apiGet<PaymentMethodView[]>('/host/payment-methods').then((r) => setItems(r.ok && Array.isArray(r.data) ? r.data : []));
  }, []);
  useEffect(() => {
    if (bnb) load();
  }, [bnb, load]);

  const edit = (m: PaymentMethodView) => {
    setErr(null);
    setForm({ id: m.id, type: m.type, label: m.label ?? '', instructions: m.instructions ?? '', isActive: m.isActive, values: Object.fromEntries(FIELDS[m.type].map((f) => [f.key, String(m[f.key] ?? '')])) });
    document.getElementById('method-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const body: Record<string, unknown> = { type: form.type, isActive: form.isActive };
    if (form.label.trim()) body.label = form.label.trim();
    if (form.instructions.trim()) body.instructions = form.instructions.trim();
    for (const f of FIELDS[form.type]) {
      const v = (form.values[f.key as string] ?? '').trim();
      if (v) body[f.key as string] = f.numeric ? v.replace(/\s/g, '') : v;
    }
    const r = form.id ? await apiPut(`/host/payment-methods/${form.id}`, body) : await apiPost('/host/payment-methods', body);
    setBusy(false);
    if (r.ok) {
      notify('Payment method saved.');
      setForm(empty());
      load();
    } else setErr(r.error || 'Not saved.');
  };
  const remove = async (m: PaymentMethodView) => {
    if (!(await confirmAction({ title: 'Delete this payment method?', description: 'Bookings already accepted keep the details they were given.', confirmLabel: 'Delete', destructive: true }))) return;
    const r = await apiDelete(`/host/payment-methods/${m.id}`);
    if (r.ok) {
      if (form.id === m.id) setForm(empty());
      load();
    } else notify(r.error || 'Not deleted.', 'error');
  };

  if (bnb === false) return <p className="rounded-[18px] border border-[#E8EBF0] bg-white p-6 text-center">BnB Stays is not available right now.</p>;

  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <PageHeader
          title="Payment details for guests"
          description="How your BnB guests pay you on arrival or at check-out. Guests see these details only on their own booking, after you accept. Pay-now bookings are paid to CribSpot instead; your earnings from them are under Earnings and withdrawals."
        />
        <SettingsLayout
          sections={[
            ['methods', 'Your methods'],
            ['method-form', form.id ? 'Edit method' : 'Add a method'],
            ['about', 'Who sees them'],
          ]}
        >
          <SectionCard title="Your methods" id="methods">
            {!items ? (
              <div className="h-24 animate-pulse rounded-xl bg-[#EEF1F5]" aria-busy="true" />
            ) : !items.length ? (
              <EmptyState title="No payment methods yet" text="Add at least one before you accept a booking with pay on arrival or at check-out, so your guest knows how to pay." />
            ) : (
              <ul className="divide-y divide-[#E8EBF0]">
                {items.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">{m.label || METHOD_LABEL[m.type]}</p>
                        <StatusPill tone={m.isActive ? 'green' : 'grey'}>{m.isActive ? 'Shown to guests' : 'Not shown to guests'}</StatusPill>
                      </div>
                      <p className="text-sm text-[#5F6673]">{METHOD_LABEL[m.type]}</p>
                      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-sm">
                        {FIELDS[m.type].map((f) =>
                          m[f.key] ? (
                            <div key={f.key as string} className="contents">
                              <dt className="text-[#5F6673]">{f.label.replace(' (optional)', '')}</dt>
                              <dd className="font-medium">{String(m[f.key])}</dd>
                            </div>
                          ) : null
                        )}
                      </dl>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" aria-label={`Edit ${m.label || METHOD_LABEL[m.type]}`} onClick={() => edit(m)}>
                        <Pencil className="mr-1 h-4 w-4" aria-hidden /> Edit
                      </Button>
                      <Button variant="outline" size="sm" aria-label={`Delete ${m.label || METHOD_LABEL[m.type]}`} onClick={() => remove(m)}>
                        <Trash2 className="mr-1 h-4 w-4" aria-hidden /> Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <FormSection id="method-form" title={form.id ? 'Edit payment method' : 'Add a payment method'} description="Guests pay you directly with these details.">
            <form onSubmit={save} className="space-y-4">
              <div>
                <Label htmlFor="m-type">Method</Label>
                <select id="m-type" className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm" value={form.type} disabled={!!form.id} onChange={(e) => setForm({ ...form, type: e.target.value as Type, values: {} })}>
                  {(Object.keys(METHOD_LABEL) as Type[]).map((t) => (
                    <option key={t} value={t}>
                      {METHOD_LABEL[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {FIELDS[form.type].map((f) => (
                  <div key={f.key as string}>
                    <Label htmlFor={`m-${f.key as string}`}>{f.label}</Label>
                    <Input id={`m-${f.key as string}`} inputMode={f.numeric ? 'numeric' : undefined} value={form.values[f.key as string] ?? ''} onChange={(e) => setForm({ ...form, values: { ...form.values, [f.key as string]: e.target.value } })} autoComplete="off" />
                    {f.hint ? <p className="mt-1 text-xs text-[#5F6673]">{f.hint}</p> : null}
                  </div>
                ))}
                <div>
                  <Label htmlFor="m-label">Name for this method (optional)</Label>
                  <Input id="m-label" maxLength={60} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. My business till" />
                </div>
              </div>
              <div>
                <Label htmlFor="m-instr">Instructions for guests (optional)</Label>
                <Textarea id="m-instr" maxLength={1000} rows={3} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[#004AAD]" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Show this method to guests
              </label>
              {err ? (
                <p className="text-sm text-red-700" role="alert">
                  {err}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  {busy ? 'Saving…' : form.id ? 'Save changes' : 'Add method'}
                </Button>
                {form.id ? (
                  <Button type="button" variant="outline" onClick={() => { setErr(null); setForm(empty()); }}>
                    Cancel
                  </Button>
                ) : null}
              </div>
            </form>
          </FormSection>

          <SectionCard title="Who sees them" id="about">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>A copy of your active methods is shown only to the guest of a booking you accepted with pay on arrival or at check-out.</li>
              <li>Changes never alter bookings already accepted: they keep the details they were given.</li>
              <li>Bank account numbers are stored encrypted.</li>
              <li>CribSpot does not handle this money. Where CribSpot sends your pay-now earnings is set in Payout methods.</li>
            </ul>
          </SectionCard>
        </SettingsLayout>
      </div>
    </Guard>
  );
}
