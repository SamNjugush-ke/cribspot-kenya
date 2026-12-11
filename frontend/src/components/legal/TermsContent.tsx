'use client';
// frontend/src/components/legal/TermsContent.tsx — the Terms text (W7f, A-66). DRAFT FOR LEGAL REVIEW (see
// app/terms/page.tsx). Every figure comes from the public settings through usePlatformRules (SC-21).
import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatDays, formatHours, usePlatformRules } from '@/lib/platformRules';
import { kes } from '@/lib/format';
import { CookieChoicesLink } from '@/components/site/ConsentBanner';

/** The fixed revision date of this text (changes only when the text changes). */
export const TERMS_REVISED = '7 December 2026';
const CONTACT_EMAIL = 'info@cribspot.co.ke';

const SECTIONS: [string, string][] = [
  ['platform', 'The platform'],
  ['accounts', 'Accounts'],
  ['listings', 'Listings and content'],
  ['packages', 'Packages for listers and hosts'],
  ['bnb-guests', 'BnB Stays for guests'],
  ['bnb-hosts', 'BnB Stays for hosts'],
  ['contact-messages', 'Phone numbers and messages'],
  ['agents-comments', 'Agents and blog comments'],
  ['privacy', 'Privacy and data protection'],
  ['cookies', 'Cookies and ads'],
  ['ip', 'Intellectual property'],
  ['disclaimers', 'Disclaimers and liability'],
  ['changes', 'Changes to these terms'],
  ['contact', 'Contact us'],
];

function S({ id, n, children }: { id: string; n: number; children: ReactNode }) {
  const title = SECTIONS.find(([k]) => k === id)?.[1];
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24 border-t border-[#ECEEF1] py-6">
      <h2 id={`${id}-h`} className="lp-h2 mb-3 !text-[22px]">
        {n}. {title}
      </h2>
      <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-[#3D4450] [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">{children}</div>
    </section>
  );
}

export function TermsContent() {
  const r = usePlatformRules();
  const t = r.bnb.timing;
  const p = r.payments;
  const fee = r.currentFee?.description ?? 'shown when the host accepts a booking';
  return (
    <div className="lp-wrap grid gap-10 py-10 lg:grid-cols-[240px_minmax(0,1fr)]">
      <nav aria-label="Contents" className="lg:sticky lg:top-24 lg:self-start">
        <p className="mb-2 text-sm font-bold text-[#00214F]">Contents</p>
        <ol className="flex flex-col gap-1 text-sm">
          {SECTIONS.map(([id, label], i) => (
            <li key={id}>
              <a href={`#${id}`} className="lp-focus rounded text-[#004AAD] hover:underline">
                {i + 1}. {label}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <article className="min-w-0 max-w-3xl">
        <h1 className="lp-h1 !text-[40px]">Terms and conditions</h1>
        <p className="mt-3 text-[#4A5160]">These terms govern your use of CribSpot Kenya (the “platform”), operated by CribSpot Africa Limited. By using the platform you agree to them.</p>
        <p className="mt-1 text-sm text-[#5F6673]">Last updated: {TERMS_REVISED}</p>

        <S id="platform" n={1}>
          <p>CribSpot Kenya offers two services: <strong>Rentals</strong> (homes and commercial space let by the month) and <strong>BnB Stays</strong> (places for a night, a weekend or longer). Homes for sale are coming soon.</p>
          <p>CribSpot is not an estate agent, landlord or property manager unless we say so. We do not inspect every listing: check a place and the person letting it before you pay or move in.</p>
        </S>
        <S id="accounts" n={2}>
          <p>Give accurate details and keep your password safe. Listers and hosts must keep a working phone number on their account. Tell us at once if you think someone else is using your account. We may suspend or close accounts that break these terms.</p>
        </S>
        <S id="listings" n={3}>
          <p>By listing a property you confirm you may let it and that what you publish is true. Not allowed:</p>
          <ul>
            <li>fraudulent or misleading listings, prices or photos;</li>
            <li>illegal, hateful or harassing content;</li>
            <li>other people’s personal data, or photos you have no right to use.</li>
          </ul>
          <p>We may unpublish, suspend or remove listings that break these terms or the law.</p>
        </S>
        <S id="packages" n={4}>
          <p>Publishing and featuring listings uses a package allowance. An allowance used to publish or feature a listing is not returned if you later unpublish or unfeature it. Package prices and allowances are shown on the packages page and may change for new purchases.</p>
        </S>
        <S id="bnb-guests" n={5}>
          <ul>
            <li><strong>Requesting dates.</strong> You send a request for your dates; the dates are held for you while the host decides. The host has {formatHours(t.hostAnswerHours)} to accept or decline, or the request expires and the dates are freed.</li>
            <li><strong>When you pay.</strong> When the host accepts, they choose when you pay: now with M-PESA through CribSpot, on arrival, or at check-out. If they choose pay now, you have {formatHours(t.paymentHours)} to pay, or the booking expires. Money you pay through CribSpot is held until your stay; if you pay on arrival or at check-out, you pay the host directly.</li>
            <li><strong>Cancellations and refunds.</strong> Each stay shows its cancellation policy; the refund you are owed follows that policy as it was when you booked. When a refund is sent, your trip shows Refund pending until you confirm you received it, then Refunded. If you do not answer, the refund is recorded as received {formatDays(t.refundAutoConfirmDays)} after it is sent.</li>
            <li><strong>Problems and disputes.</strong> If something goes wrong, open a dispute from your trip or contact support. A CribSpot admin reviews disputes and contacts both of you.</li>
          </ul>
        </S>
        <S id="bnb-hosts" n={6}>
          <ul>
            <li>Keep your listing, prices and calendar accurate, and honour every confirmed booking.</li>
            <li>For pay on arrival or at check-out, give guests correct payment details; they are shown only to that booking’s guest. When a guest says they paid you, confirm within {formatHours(t.hostConfirmHours)}.</li>
            <li>Money a guest pays through CribSpot is held and becomes available to you {formatDays(p.releaseDelayDays)} after check-in, less the processing fee in force when you accepted the booking (currently {fee}).</li>
            <li>You can withdraw available money from {kes(p.minWithdrawalKes)}. Payouts are sent by CribSpot staff to the payout method you add; after you add or change payout details there is a waiting period of {formatHours(p.payoutCoolingOffHours)} before they can be used.</li>
            <li>{p.cribspotBearsMpesaCharges ? 'CribSpot pays the M-PESA charges on payouts and refunds.' : 'M-PESA charges on payouts and refunds are deducted from the amount sent; we tell you the amount before it is sent.'}</li>
          </ul>
        </S>
        <S id="contact-messages" n={7}>
          <p>A lister’s or host’s phone number is shown to visitors who choose to reveal it, so they can get in touch about a listing. Keep conversations respectful and about the listing or booking. To prevent fraud and keep people safe, CribSpot may review messages sent on the platform. Never share your M-PESA PIN: we will never ask for it.</p>
        </S>
        <S id="agents-comments" n={8}>
          <p><strong>Agents</strong> appear once CribSpot has reviewed their profile and are responsible for the details they give. <strong>Blog comments</strong> must be respectful; we may hide or remove comments that break these terms.</p>
        </S>
        <S id="privacy" n={9}>
          <p>We handle personal data in line with Kenya’s Data Protection Act, 2019.</p>
          <ul>
            <li><strong>What we collect:</strong> your name, email address and phone number; listings and photos you upload; bookings, payment records and M-PESA receipts; payout details; messages and support tickets; and, with your consent, how you use the site.</li>
            <li><strong>Why:</strong> to run your account, show listings, handle bookings, payments, refunds and payouts, keep the platform safe, answer you, and meet legal duties.</li>
            <li><strong>Who we share it with:</strong> the other party to a booking or enquiry (only what they need), Safaricom (M-PESA) to process payments, and the companies that send our email and host our services.</li>
            <li><strong>How long we keep it:</strong> while your account is open, and afterwards only as long as needed for bookings, payments, disputes and the law.</li>
            <li><strong>Your rights:</strong> you can ask to see, correct or delete your data, and object to how we use it. Write to <a className="font-semibold text-[#004AAD] underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</li>
          </ul>
        </S>
        <S id="cookies" n={10}>
          <p>Essential storage keeps you signed in and remembers your choices. Analytics (Google Analytics and our own visit counts) run only if you choose “Accept all”. Ads on articles and listings are not personalised unless you choose “Accept all”. You can change your mind at any time: <CookieChoicesLink className="font-semibold text-[#004AAD] underline" />.</p>
        </S>
        <S id="ip" n={11}>
          <p>CribSpot’s name, design and software belong to CribSpot Africa Limited. You keep ownership of what you upload and allow us to show it to run and promote the platform.</p>
        </S>
        <S id="disclaimers" n={12}>
          <p>The platform is provided as it is. As far as the law allows, CribSpot is not liable for indirect losses or for disputes between users, but nothing in these terms limits rights you have under Kenyan law.</p>
        </S>
        <S id="changes" n={13}>
          <p>We may update these terms; the date at the top shows the latest revision. Using the platform after a change means you accept it.</p>
        </S>
        <S id="contact" n={14}>
          <p>
            Questions about these terms or your data: <a className="font-semibold text-[#004AAD] underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>, or <Link className="font-semibold text-[#004AAD] underline" href="/contact">Help and contact</Link>.
          </p>
        </S>
      </article>
    </div>
  );
}
