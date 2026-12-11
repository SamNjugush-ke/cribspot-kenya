// frontend/src/app/stays/page.tsx — the BnB Stays landing page (A-52; rebuilt to the approved design in W7d, A-64,
// docs/design/landing/Stays.mockup.html): photo banner with the search pill, kinds of stay, stays for the coming
// weekend with their totals, where to next, how booking works and the host band. Real data from the public API,
// server-rendered and revalidated every 5 minutes (lib/landing.ts).
import type { Metadata } from "next";
import Link from "next/link";
import { LANDING_REVALIDATE, stayDestinations, stayPlaces, weekendStays } from "@/lib/landing";
import { hubDisplay, hubText } from "@/components/hub/fonts";
import { StandInPhoto, type StandIn } from "@/components/site/StandInPhoto";
import { LandingGrid } from "@/components/landing/LandingGrid";
import { StaySearchBar } from "@/components/landing/StaySearchBar";
import { StayKinds } from "@/components/landing/StayKinds";
import { ListYourPlaceLink } from "@/components/landing/ListYourPlaceLink";
import { resolveUploadUrl } from "@/lib/apiOrigin";

export const revalidate = LANDING_REVALIDATE;

export const metadata: Metadata = {
  title: { absolute: "BnB Stays in Kenya — nights and weekends | CribSpot Kenya" },
  description:
    "Book BnB stays across Kenya for a night, a weekend or longer: entire places, private rooms and more, with the full price for your dates before you request.",
  alternates: { canonical: "/stays" },
  openGraph: { url: "/stays", title: "BnB Stays in Kenya | CribSpot Kenya" },
};

// The approved copy. No figures in it (the host's answer window is shown on each stay page from the settings).
const STEPS = [
  { title: "Request your dates", text: "See free nights and the full price, then send a request. The host answers within the time shown." },
  { title: "Get confirmed", text: "The host accepts and sets when you pay: now with M-PESA through CribSpot, on arrival, or at check-out. Your trip page shows when it is confirmed." },
  { title: "Check in", text: "Get the exact address and check-in details, and message your host any time." },
];

const DESTINATION_FALLBACK: StandIn[] = ["landing/hero-city", "landing/s-pier", "hub/stay", "hub/sale", "landing/s-house"];

const weekendLabel = (d: { checkIn: string; checkOut: string }) => {
  const f = (ymd: string, month: boolean) =>
    new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", ...(month ? { month: "short" } : {}), timeZone: "UTC" });
  return `${f(d.checkIn, false)} to ${f(d.checkOut, true)}, totals for 2 nights.`;
};

export default async function StaysLanding() {
  const [{ cards, dates }, places, where] = await Promise.all([weekendStays(), stayDestinations(), stayPlaces()]);
  return (
    <div className={`lp-root ${hubDisplay.variable} ${hubText.variable}`}>
      {/* 1. Hero */}
      <section className="lp-wrap pt-5" aria-labelledby="lp-h1">
        <div className="relative flex min-h-[460px] flex-col justify-end overflow-hidden rounded-[28px]">
          <div className="absolute inset-0" aria-hidden>
            <StandInPhoto id="hub/stay" sizes="(max-width: 1279px) 100vw, 1232px" priority className="object-cover" />
          </div>
          <div className="lp-hero-shade absolute inset-0" aria-hidden />
          <div className="relative flex flex-col gap-5 p-5 text-white md:p-10 md:pb-9">
            <h1 id="lp-h1" className="lp-h1 max-w-[760px] !text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
              Stays for a night, a weekend or a week.
            </h1>
            <StaySearchBar places={where.places} maxGuests={where.maxGuests} />
          </div>
        </div>
      </section>

      {/* 2 + 3. Kinds of stay (chips) filtering the weekend stays */}
      {cards.length ? (
        <StayKinds cards={cards}>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="lp-weekend" className="lp-h2">
                {dates ? "Stays for this weekend" : "Stays to book"}
              </h2>
              <p className="mt-1 text-[#5F6673]">{dates ? weekendLabel(dates) : "Nightly prices. Choose your dates to see each total."}</p>
            </div>
            <Link href={dates ? `/stays/search?checkIn=${dates.checkIn}&checkOut=${dates.checkOut}` : "/stays/search"} className="lp-focus rounded font-bold text-brand-blue hover:text-[#003a8a]">
              See all stays
            </Link>
          </div>
        </StayKinds>
      ) : null}

      {/* 4. Where to next */}
      <section className="bg-[#F4F7FB]" aria-labelledby="lp-where">
        <div className="lp-wrap py-12">
          <h2 id="lp-where" className="lp-h2 mb-4">
            Where to next
          </h2>
          <LandingGrid count={places.length} phone="two" label="Destinations">
            {places.map((p, i) => (
              <li key={p.county}>
                <Link href={`/stays/search?county=${encodeURIComponent(p.county)}`} className="lp-card lp-focus group relative block aspect-[4/5] overflow-hidden rounded-[20px] text-white">
                  {p.photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the county's newest stay photo, from the API origin
                    <img src={resolveUploadUrl(p.photo)} alt="" loading="lazy" className="lp-zoom absolute inset-0 h-full w-full object-cover" />
                  ) : (
                    <StandInPhoto id={DESTINATION_FALLBACK[i % DESTINATION_FALLBACK.length]} sizes="(max-width: 767px) 45vw, 240px" className="lp-zoom object-cover" />
                  )}
                  <span className="lp-tile-shade absolute inset-0" aria-hidden />
                  <span className="absolute inset-x-[18px] bottom-4 flex flex-col gap-0.5">
                    <strong className="lp-display text-2xl">{p.county}</strong>
                    <span className="text-sm text-[#DCE7F5]">
                      {p.count} stay{p.count === 1 ? "" : "s"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </LandingGrid>
        </div>
      </section>

      {/* 5. How booking works */}
      <section className="lp-wrap py-12" aria-labelledby="lp-how">
        <h2 id="lp-how" className="lp-h2 mb-5">
          How booking works
        </h2>
        <LandingGrid count={3} max={3} as="ol" phone="stack" label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex h-full flex-col gap-2.5 rounded-[18px] border border-[#E2E5EA] p-[22px]">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-blue font-extrabold text-white" aria-hidden>
                {i + 1}
              </span>
              <strong className="text-[17px]">{s.title}</strong>
              <span className="text-[15px] leading-normal text-[#4A5160]">{s.text}</span>
            </li>
          ))}
        </LandingGrid>
      </section>

      {/* 6. Host band */}
      <section className="lp-wrap mb-14" aria-labelledby="lp-cta">
        <div className="lp-band">
          <div className="absolute inset-0 opacity-[.22]" aria-hidden>
            <StandInPhoto id="landing/s-bedroom" sizes="(max-width: 1279px) 100vw, 1232px" className="object-cover" />
          </div>
          <div className="relative flex-[1_1_420px]">
            <h2 id="lp-cta" className="lp-display text-[32px] tracking-[-1px] md:text-4xl">
              Earn from your spare room or cottage
            </h2>
            <p className="mt-2 max-w-[540px] text-[17px] text-[#D3DFEF]">Set your price and your calendar, and choose when guests pay: through CribSpot into your wallet, on arrival, or at check-out.</p>
          </div>
          <ListYourPlaceLink service="stays" className="lp-focus relative rounded-xl bg-white px-[22px] py-3.5 font-bold text-brand-blue hover:bg-white/90" />
        </div>
      </section>
    </div>
  );
}
