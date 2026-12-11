// frontend/src/app/rentals/page.tsx — the Rentals landing page (A-52; rebuilt to the approved design in W7d, A-64,
// docs/design/landing/Rentals.mockup.html): hero with search and quick searches, browse by type, the 10 newest
// rentals, explore by county (constituency breakdown, S-4), renting advice and the list-your-property band.
// Real data from the public API, server-rendered and revalidated every 5 minutes (lib/landing.ts). The SEO title,
// description and canonical are those the former homepage had (W5 CF-2).
import type { Metadata } from "next";
import Link from "next/link";
import { LANDING_REVALIDATE, RENTAL_TYPES, latestPosts, newestRentals, rentalCounties } from "@/lib/landing";
import { hubDisplay, hubText } from "@/components/hub/fonts";
import { StandInPhoto, type StandIn } from "@/components/site/StandInPhoto";
import { LandingGrid } from "@/components/landing/LandingGrid";
import { ListingTile } from "@/components/landing/ListingTile";
import { RentalSearchBar } from "@/components/landing/RentalSearchBar";
import { CountyExplorer } from "@/components/landing/CountyExplorer";
import { ListYourPlaceLink } from "@/components/landing/ListYourPlaceLink";
import { resolveUploadUrl } from "@/lib/apiOrigin";
import { dayLabel } from "@/lib/format";

export const revalidate = LANDING_REVALIDATE;

export const metadata: Metadata = {
  title: { absolute: "CribSpot Kenya | Houses, Bedsitters & Apartments for Rent" },
  description:
    "Find houses, bedsitters, apartments and rental properties across Kenya. Browse verified listings, compare rental options, or list your property on CribSpot Kenya.",
  alternates: { canonical: "/rentals" },
  openGraph: { url: "/rentals", title: "CribSpot Kenya | Houses, Bedsitters & Apartments for Rent" },
};

const QUICK: [string, Record<string, string>][] = [
  ["Bedsitters in Nairobi", { type: "Bedsitter", county: "Nairobi" }],
  ["2 bedrooms in Kilimani", { beds: "2", area: "Kilimani" }],
  ["Under KES 15,000", { max: "15000" }],
  ["Near the CBD", { area: "CBD" }],
];

// Unit-type icons from the approved design.
const TYPE_ICON: Record<(typeof RENTAL_TYPES)[number], string> = {
  Bedsitter: "M4 20V8h16v12M4 14h16",
  Studio: "M3 20V9h18v11M8 20v-5h8v5",
  Apartment: "M5 21V3h14v18M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2",
  Bungalow: "M4 21V9l8-5 8 5v12M9 21v-6h6v6",
  Townhouse: "M2 21V10l5-4 5 4 5-4 5 4v11",
  Mansion: "M3 21V8l9-5 9 5v13M8 21v-6h8v6",
  Hostel: "M4 18v-6h16v6M4 18v3M20 18v3M7 12V9h4v3",
  Shop: "M4 9h16l-1-5H5zM5 9v12h14V9M10 21v-6h4v6",
  Office: "M4 21V5h10v16M14 9h6v12M7 9h2M7 13h2M7 17h2",
};

const ARTICLE_FALLBACK: StandIn[] = ["landing/r-balcony", "landing/r-kitchen", "landing/hero-city", "landing/r-street", "landing/rent-palms"];

function SectionHead({ id, title, sub, href, cta }: { id: string; title: string; sub?: string; href?: string; cta?: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id={id} className="lp-h2">
          {title}
        </h2>
        {sub ? <p className="mt-1 text-[#5F6673]">{sub}</p> : null}
      </div>
      {href ? (
        <Link href={href} className="lp-focus rounded font-bold text-brand-blue hover:text-[#003a8a]">
          {cta}
        </Link>
      ) : null}
    </div>
  );
}

export default async function RentalsLanding() {
  const [homes, counties, posts] = await Promise.all([newestRentals(), rentalCounties(), latestPosts()]);
  const search = (k: Record<string, string>) => `/rentals/search?${new URLSearchParams(k)}`;
  return (
    <div className={`lp-root ${hubDisplay.variable} ${hubText.variable}`}>
      {/* 1. Hero */}
      <section className="lp-wrap flex flex-wrap items-center gap-10 pb-10 pt-8 md:pt-12" aria-labelledby="lp-h1">
        <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-[22px]">
          <h1 id="lp-h1" className="lp-h1">
            Your next home,
            <br />
            by the month.
          </h1>
          <p className="max-w-[500px] text-lg leading-normal text-[#4A5160]">Bedsitters, apartments and family houses in all 47 counties. Contact listers directly and move in sooner.</p>
          <RentalSearchBar />
          <ul className="flex flex-wrap gap-2" aria-label="Quick searches">
            {QUICK.map(([label, q]) => (
              <li key={label}>
                <Link href={search(q)} className="lp-focus inline-block rounded-full border border-[#D7DCE3] bg-white px-3.5 py-2 text-sm font-semibold text-[#1E1E1E] hover:border-brand-blue">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="lp-collage" aria-hidden>
          <div className="relative row-span-2 overflow-hidden rounded-3xl">
            <StandInPhoto id="landing/hero-city" sizes="(max-width: 1279px) 30vw, 340px" priority className="object-cover" />
          </div>
          <div className="relative overflow-hidden rounded-3xl">
            <StandInPhoto id="hub/rent" sizes="(max-width: 1279px) 25vw, 280px" className="object-cover" />
          </div>
          <div className="relative overflow-hidden rounded-3xl">
            <StandInPhoto id="landing/r-balcony" sizes="(max-width: 1279px) 25vw, 280px" className="object-cover" />
          </div>
        </div>
      </section>

      {/* 2. Browse by type */}
      <section className="lp-wrap pb-10 pt-2" aria-labelledby="lp-types">
        <h2 id="lp-types" className="lp-h2 mb-4">
          Browse by type
        </h2>
        <LandingGrid count={RENTAL_TYPES.length} max={9} label="Unit types">
          {RENTAL_TYPES.map((t) => (
            <li key={t}>
              <Link href={search({ type: t })} className="lp-focus flex h-full flex-col gap-2.5 rounded-2xl bg-[#F4F7FB] p-4 font-bold text-[#1E1E1E] hover:bg-[#EAF3FE]">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-white text-brand-blue">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden>
                    <path d={TYPE_ICON[t]} />
                  </svg>
                </span>
                <span className="text-[15px]">{t}</span>
              </Link>
            </li>
          ))}
        </LandingGrid>
      </section>

      {/* 3. New this week */}
      {homes.length ? (
        <section className="lp-wrap pb-12 pt-2" aria-labelledby="lp-new">
          <SectionHead id="lp-new" title="New this week" sub="Freshly listed homes, ready to view." href="/rentals/search" cta="See all rentals" />
          <LandingGrid count={homes.length} label="New rentals">
            {homes.map((h, i) => (
              <li key={h.id}>
                <ListingTile card={h} kind="rental" priority={i < 5} />
              </li>
            ))}
          </LandingGrid>
        </section>
      ) : null}

      {/* 4. Explore by county */}
      <section className="bg-[#F4F7FB]" aria-labelledby="lp-counties">
        <div className="lp-wrap py-12">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="lp-counties" className="lp-h2">
                Explore by county
              </h2>
              <p className="mt-1 text-[#5F6673]">Open a county to see rentals in each constituency.</p>
            </div>
            <Link href="/rentals/search" className="lp-focus rounded font-bold text-brand-blue hover:text-[#003a8a]">
              All counties
            </Link>
          </div>
          <CountyExplorer counties={counties} />
        </div>
      </section>

      {/* 5. Renting advice */}
      {posts.length ? (
        <section className="lp-wrap py-12" aria-labelledby="lp-advice">
          <SectionHead id="lp-advice" title="Renting advice" href="/blog" cta="All articles" />
          <LandingGrid count={posts.length} label="Articles">
            {posts.map((p, i) => (
              <li key={p.id}>
                <article className="lp-card group relative flex flex-col gap-2.5">
                  <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-[#EAF3FE]">
                    {p.cover ? (
                      // eslint-disable-next-line @next/next/no-img-element -- CMS images from the API origin
                      <img src={resolveUploadUrl(p.cover)} alt="" loading="lazy" className="lp-zoom absolute inset-0 h-full w-full object-cover" />
                    ) : (
                      <StandInPhoto id={ARTICLE_FALLBACK[i % ARTICLE_FALLBACK.length]} sizes="(max-width: 767px) 80vw, 260px" className="lp-zoom object-cover" />
                    )}
                  </div>
                  <h3 className="line-clamp-2 text-base font-bold leading-snug">
                    <Link href={p.href} className="lp-cover-link">
                      {p.title}
                    </Link>
                  </h3>
                  {p.date ? <span className="text-[13px] text-[#5F6673]">{dayLabel(p.date)}</span> : null}
                </article>
              </li>
            ))}
          </LandingGrid>
        </section>
      ) : null}

      {/* 6. CTA band */}
      <section className="lp-wrap mb-14" aria-labelledby="lp-cta">
        <div className="lp-band">
          <div className="absolute inset-0 opacity-[.22]" aria-hidden>
            <StandInPhoto id="landing/rent-palms" sizes="(max-width: 1279px) 100vw, 1232px" className="object-cover" />
          </div>
          <div className="relative flex-[1_1_420px]">
            <h2 id="lp-cta" className="lp-display text-[32px] tracking-[-1px] md:text-4xl">
              Have a place to let?
            </h2>
            <p className="mt-2 max-w-[520px] text-[17px] text-[#D3DFEF]">List it on CribSpot and get calls and messages from people looking in your area.</p>
          </div>
          <ListYourPlaceLink service="rentals" className="lp-focus relative rounded-xl bg-white px-[22px] py-3.5 font-bold text-brand-blue hover:bg-white/90" />
        </div>
      </section>
    </div>
  );
}
