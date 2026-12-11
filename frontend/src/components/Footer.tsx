'use client';
// frontend/src/components/Footer.tsx — the site footer (W4-B2; simplified in W7d, A-64, to the approved landing
// design; W7f, A-66): ©, "Developed by Salotech", About, Contact, Terms. It keeps two working functions
// of the former footer: the newsletter (D-34 double opt-in; the only general sign-up) and "Cookie choices" (W7-5).
import Link from 'next/link';
import { useState } from 'react';
import { apiPost } from '@/lib/api';
import { ROUTES } from '@/lib/routes';
import { CookieChoicesLink } from '@/components/site/ConsentBanner';
import { hubText } from '@/components/hub/fonts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function Footer() {
  const [email, setEmail] = useState('');
  const [ok, setOk] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  // D-34 (T-044): double opt-in — the address is subscribed only after the emailed link is used.
  const subscribe = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setOk(null);
    setSending(true);
    const res = await apiPost<{ message?: string }>('/newsletter/subscribe', { email });
    setSending(false);
    if (res.ok) {
      setOk({ kind: 'ok', text: 'Check your inbox: we sent you a link to confirm your subscription.' });
      setEmail('');
    } else {
      setOk({ kind: 'error', text: res.status === 429 ? 'Too many attempts. Please try again later.' : (res.data as { message?: string } | null)?.message || 'Please try again.' });
    }
  };

  const link = 'lp-focus rounded text-[#5F6673] hover:text-brand-blue';
  return (
    <footer className={`border-t border-[#ECEEF1] bg-white ${hubText.className}`}>
      <div className="mx-auto flex max-w-[1280px] flex-col gap-5 px-4 py-7 text-sm text-[#5F6673] md:px-6">
        <form onSubmit={subscribe} className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-describedby="footer-newsletter-note">
          <label htmlFor="footer-newsletter" className="font-semibold text-[#1E1E1E]">
            Email address
          </label>
          <Input id="footer-newsletter" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required className="h-9 w-64 max-w-full" />
          <Button type="submit" size="sm" disabled={sending}>
            {sending ? 'Sending…' : 'Subscribe'}
          </Button>
          <span id="footer-newsletter-note" className="text-xs">
            Weekly new listings. Unsubscribe at any time.
          </span>
          <span aria-live="polite" className="w-full">
            {ok ? <span className={`text-xs ${ok.kind === 'ok' ? 'text-green-800' : 'text-red-700'}`}>{ok.text}</span> : null}
          </span>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            © {new Date().getFullYear()} CribSpot Kenya. Developed by{' '}
            <a className={`${link} font-semibold`} href="https://www.salotech.co.ke" target="_blank" rel="noopener">
              Salotech
            </a>
          </span>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Link className={link} href="/about">
              About
            </Link>
            <Link className={link} href={ROUTES.help}>
              Contact
            </Link>
            <Link className={link} href="/terms">
              Terms
            </Link>
            <CookieChoicesLink className={link} />
          </nav>
        </div>
      </div>
    </footer>
  );
}
