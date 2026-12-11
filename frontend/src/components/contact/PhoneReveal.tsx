'use client';
// frontend/src/components/contact/PhoneReveal.tsx — CF-3 (A-54): the lister's or host's phone, masked behind
// an eye until the visitor asks (each reveal is recorded as a lead and rate-limited by the API). Once shown:
// one format (+254 7xx xxx xxx), a tel: link, and Call / WhatsApp buttons.
import { useState } from 'react';
import { Eye, MessageSquareText, PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { kePhone, phoneDigits } from '@/lib/format';

type Result = { ok: true; value: string } | { ok: false; code: string; message: string };

const ERRORS: Record<string, string> = {
  RATE_LIMITED: 'You have viewed many contacts recently. Please try again later.',
  LISTING_NOT_FOUND: 'This listing is no longer available.',
  NOT_FOUND: 'This listing is no longer available.',
};

export function PhoneReveal({ who, reveal }: { who: 'lister' | 'host'; reveal: () => Promise<Result> }) {
  const [phone, setPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [none, setNone] = useState(false);

  const show = async () => {
    setBusy(true);
    setErr(null);
    const r = await reveal();
    setBusy(false);
    if (r.ok) setPhone(r.value);
    else if (r.code === 'CONTACT_NOT_AVAILABLE') {
      setNone(true);
      setErr(`The ${who} has not shared a phone number. Send a message instead.`);
    } else setErr(ERRORS[r.code] ?? 'We could not show the number. Please try again.');
  };

  const digits = phone ? phoneDigits(phone) : '';
  return (
    <div className="space-y-2" aria-live="polite">
      {phone ? (
        <>
          <p className="flex items-center gap-2 text-sm">
            <PhoneCall className="h-4 w-4 text-brand-blue" aria-hidden />
            <a className="font-semibold underline hover:text-brand-blue" href={`tel:+${digits}`}>
              {kePhone(phone)}
            </a>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium hover:bg-accent">
              <MessageSquareText className="h-4 w-4 text-brand-blue" aria-hidden /> WhatsApp
            </a>
            <a href={`tel:+${digits}`} className="flex items-center justify-center gap-2 rounded-lg bg-brand-blue px-3 py-2 text-sm font-medium text-white hover:opacity-90">
              <PhoneCall className="h-4 w-4" aria-hidden /> Call
            </a>
          </div>
        </>
      ) : none ? null : (
        <Button type="button" variant="outline" className="w-full justify-start gap-2" aria-label={`Show phone number of the ${who}`} disabled={busy} onClick={show}>
          <Eye className="h-4 w-4" aria-hidden />
          <span>Show phone</span>
          <span className="ml-auto tracking-widest text-muted-foreground" aria-hidden>
            ••• ••• •••
          </span>
        </Button>
      )}
      {err ? <p className="text-sm text-red-700">{err}</p> : null}
    </div>
  );
}
