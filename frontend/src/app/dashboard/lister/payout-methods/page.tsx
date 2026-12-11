'use client';
// frontend/src/app/dashboard/lister/payout-methods/page.tsx — W6 (A-55, spec §6): where CribSpot pays the host's
// withdrawals. Separate from "Payment details for guests" (pay on arrival / at check-out). Adding or removing one needs
// the password, emails the host and starts a security wait (setting); the first one is name-checked by CribSpot.
import { useCallback, useEffect, useState } from 'react';
import Guard from '@/components/auth/Guard';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { dateTimeLabel } from '@/lib/format';
import { formatHours, usePlatformRules } from '@/lib/platformRules';
import { Button } from '@/components/ui/button';
import { EmptyState, FormSection, PageHeader, SectionCard, SettingsLayout, StatusPill } from '@/components/dashboard/blocks';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from '@/lib/phone';

type Method = { id: string; type: 'MPESA' | 'BANK'; accountName: string; display: string; nameCheck: string; usable: boolean; usableFrom: string; notUsableBecause: string | null; createdAt: string };

export default function PayoutMethodsPage() {
  const rules = usePlatformRules();
  const [rows, setRows] = useState<Method[] | null>(null);
  const [removing, setRemoving] = useState<Method | null>(null);
  const load = useCallback(() => apiGet<Method[]>('/wallet/payout-methods').then((r) => setRows(r.ok && r.data ? r.data : [])), []);
  useEffect(() => {
    void load();
  }, [load]);
  const wait = rules.payments.payoutCoolingOffHours;
  const pill = (m: Method) =>
    m.usable ? (
      <StatusPill tone="green">Ready for withdrawals</StatusPill>
    ) : m.nameCheck === 'PENDING' ? (
      <StatusPill tone="amber">Waiting for CribSpot to check the name</StatusPill>
    ) : m.nameCheck === 'REJECTED' ? (
      <StatusPill tone="red">The name could not be matched to you</StatusPill>
    ) : (
      <StatusPill tone="amber">Usable from {dateTimeLabel(m.usableFrom)}</StatusPill>
    );
  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <PageHeader title="Payout methods" description="Where CribSpot sends your withdrawals. Payment details for guests (pay on arrival or at check-out) are set separately." />
        <SettingsLayout
          sections={[
            ['methods', 'Your payout methods'],
            ['add', 'Add a payout method'],
            ['security', 'Security'],
          ]}
        >
          <SectionCard title="Your payout methods" id="methods">
            {!rows ? (
              <div className="h-24 animate-pulse rounded-xl bg-[#EEF1F5]" aria-busy="true" />
            ) : !rows.length ? (
              <EmptyState title="No payout method yet" text="Add your M-PESA number or bank account below to withdraw your earnings." />
            ) : (
              <ul className="divide-y divide-[#E8EBF0]">
                {rows.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{m.display}</p>
                      <p className="text-sm text-[#5F6673]">{m.accountName}</p>
                      <div className="mt-1">{pill(m)}</div>
                    </div>
                    <Button variant="outline" onClick={() => setRemoving(m)} aria-label={`Remove ${m.display}`}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <AddForm onDone={load} />
          <SectionCard title="Security" id="security">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>Adding or removing a payout method needs your password, and we email you about it.</li>
              <li>{wait ? `A new payout method can be used for withdrawals after ${formatHours(wait)}.` : 'A new payout method can be used for withdrawals at once.'}</li>
              <li>Your first payout method is checked by CribSpot to make sure the name matches you.</li>
              <li>Use an account in your own name.</li>
            </ul>
          </SectionCard>
        </SettingsLayout>
        <RemoveDialog method={removing} onClose={() => setRemoving(null)} onDone={load} />
      </div>
    </Guard>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const [type, setType] = useState<'MPESA' | 'BANK'>('MPESA');
  const empty = { accountName: '', mpesaPhone: '', bankName: '', bankBranch: '', accountNumber: '', password: '' };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = f.accountName.trim().length >= 2 && f.password && (type === 'MPESA' ? normaliseKenyanMsisdn(f.mpesaPhone) !== null : f.bankName.trim().length >= 2 && f.accountNumber.trim().length >= 6);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setErr(null);
    const body = type === 'MPESA' ? { type, accountName: f.accountName, mpesaPhone: f.mpesaPhone, password: f.password } : { type, accountName: f.accountName, bankName: f.bankName, ...(f.bankBranch ? { bankBranch: f.bankBranch } : {}), accountNumber: f.accountNumber, password: f.password };
    const r = await apiPost('/wallet/payout-methods', body);
    setBusy(false);
    if (!r.ok) return setErr(r.error || 'Not added.');
    notify('Payout method added. We emailed you about it.');
    setF(empty);
    onDone();
  };
  return (
    <FormSection id="add" title="Add a payout method" description="Use an account in your own name.">
      <form onSubmit={submit} className="space-y-4">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-1 text-sm font-medium">Type</legend>
          {(['MPESA', 'BANK'] as const).map((t) => (
            <label key={t} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${type === t ? 'border-[#004AAD] bg-[#EAF3FE] font-medium' : 'border-[#E8EBF0]'}`}>
              <input type="radio" name="pm-type" checked={type === t} onChange={() => setType(t)} className="mr-2" />
              {t === 'MPESA' ? 'M-PESA' : 'Bank account'}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <Label htmlFor="pm-name">{type === 'MPESA' ? 'Name the number is registered to' : 'Account name'}</Label>
            <Input id="pm-name" value={f.accountName} onChange={set('accountName')} maxLength={120} />
          </div>
          {type === 'MPESA' ? (
            <div>
              <Label htmlFor="pm-phone">M-PESA number</Label>
              <Input id="pm-phone" inputMode="tel" value={f.mpesaPhone} onChange={set('mpesaPhone')} placeholder="0712 345 678" aria-describedby="pm-phone-h" aria-invalid={f.mpesaPhone !== '' && !normaliseKenyanMsisdn(f.mpesaPhone)} />
              <p id="pm-phone-h" className="text-xs text-[#5F6673]">{f.mpesaPhone !== '' && !normaliseKenyanMsisdn(f.mpesaPhone) ? KENYAN_PHONE_HINT : '07…, 01… or +254… all work.'}</p>
            </div>
          ) : (
            <>
              <div>
                <Label htmlFor="pm-bank">Bank</Label>
                <Input id="pm-bank" value={f.bankName} onChange={set('bankName')} maxLength={120} />
              </div>
              <div>
                <Label htmlFor="pm-branch">Branch (optional)</Label>
                <Input id="pm-branch" value={f.bankBranch} onChange={set('bankBranch')} maxLength={120} />
              </div>
              <div>
                <Label htmlFor="pm-acc">Account number</Label>
                <Input id="pm-acc" inputMode="numeric" value={f.accountNumber} onChange={set('accountNumber')} maxLength={30} autoComplete="off" />
              </div>
            </>
          )}
          <div>
            <Label htmlFor="pm-password">Your password</Label>
            <Input id="pm-password" type="password" autoComplete="current-password" value={f.password} onChange={set('password')} />
          </div>
        </div>
        {err ? (
          <p className="text-sm text-red-700" role="alert">
            {err}
          </p>
        ) : null}
        <Button type="submit" disabled={!ready || busy}>
          {busy ? 'Adding…' : 'Add payout method'}
        </Button>
      </form>
    </FormSection>
  );
}

function RemoveDialog({ method, onClose, onDone }: { method: Method | null; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setPassword('');
    setErr(null);
  }, [method]);
  if (!method) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {method.display}?</DialogTitle>
          <DialogDescription>Withdrawals can no longer be paid to it. We will email you about this change.</DialogDescription>
        </DialogHeader>
        <Label htmlFor="rm-password">Your password</Label>
        <Input id="rm-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err ? (
          <p className="text-sm text-red-700" role="alert">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!password}
            onClick={async () => {
              const r = await apiDelete(`/wallet/payout-methods/${method.id}`, { password });
              if (!r.ok) return setErr(r.error || 'Not removed.');
              notify('Payout method removed.');
              onClose();
              onDone();
            }}
          >
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
