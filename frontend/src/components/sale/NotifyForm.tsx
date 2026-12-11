'use client';
// W5 CF-2 (A-52): "Notify me" for homes for sale — subscribes the email to the existing newsletter (double
// opt-in, D-34) with the "for-sale" interest tag. The answer is the same whatever the state of the address.
import { useState } from 'react';
import { apiPost } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function NotifyForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setErr('Please enter a valid email address.');
    setBusy(true);
    const r = await apiPost<{ message: string }>('/newsletter/subscribe', { email: email.trim(), interest: 'for-sale' });
    setBusy(false);
    if (r.ok) setDone(r.data?.message || 'Check your inbox: we sent you a link to confirm.');
    else setErr(r.error || 'We could not save your request. Please try again.');
  };
  if (done)
    return (
      <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-900">
        {done} We will email you when homes for sale arrive on CribSpot.
      </p>
    );
  return (
    <form id="notify" onSubmit={submit} noValidate className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex-1">
        <Label htmlFor="sale-email">Your email address</Label>
        <Input id="sale-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'sale-err' : 'sale-help'} />
      </div>
      <Button type="submit" size="lg" disabled={busy || !email.trim()}>
        {busy ? 'Saving…' : 'Notify me'}
      </Button>
      <p id={err ? 'sale-err' : 'sale-help'} role={err ? 'alert' : undefined} className={`text-sm sm:basis-full ${err ? 'text-red-700' : 'text-muted-foreground'}`}>
        {err || 'We send a confirmation link first. Unsubscribe at any time.'}
      </p>
    </form>
  );
}
