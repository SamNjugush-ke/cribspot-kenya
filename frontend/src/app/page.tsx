// frontend/src/app/page.tsx — the CribSpot hub (A-52; rebuilt to the approved design in W7c, A-63,
// docs/design/hub/): three full-height photo panels — Rent, Stay, Own — each one link to its landing page, under
// the hub's own header. Fits the screen without scrolling at every size from 320×568 (e2e/hub.spec.ts).
// Counts and the sample listings are real data from the public API (lib/hub.ts), revalidated every 5 minutes.
import type { Metadata } from "next";
import Link from "next/link";
import { hubDoors, HUB_REVALIDATE } from "@/lib/hub";
import { HubDoors } from "@/components/hub/HubDoors";
import { HubHeader } from "@/components/hub/HubHeader";
import { hubDisplay, hubText } from "@/components/hub/fonts";

export const revalidate = HUB_REVALIDATE;

const TITLE = "CribSpot Kenya — Homes to rent, BnB stays and homes for sale";
const DESCRIPTION = "Find your next place in Kenya: monthly rentals in all 47 counties, BnB stays for nights and weekends, and homes for sale coming soon.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { url: "/", title: TITLE, description: DESCRIPTION },
  twitter: { title: TITLE, description: DESCRIPTION },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": "https://cribspot.co.ke/#org", name: "CribSpot Kenya", url: "https://cribspot.co.ke/", logo: "https://cribspot.co.ke/logo.svg", areaServed: "KE" },
    {
      "@type": "WebSite",
      "@id": "https://cribspot.co.ke/#site",
      url: "https://cribspot.co.ke/",
      name: "CribSpot Kenya",
      publisher: { "@id": "https://cribspot.co.ke/#org" },
      potentialAction: { "@type": "SearchAction", target: "https://cribspot.co.ke/rentals/search?q={query}", "query-input": "required name=query" },
    },
  ],
};

export default async function Hub() {
  const doors = await hubDoors();
  return (
    <div className={`hub-root ${hubDisplay.variable} ${hubText.variable}`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <HubHeader />
      <div className="hub-intro">
        <h1 className="hub-h1">Find your place in Kenya.</h1>
        <p className="hub-sub hub-sub-long">Rent a home for months, book a stay for a few nights, or buy a place of your own.</p>
        <p className="hub-sub hub-sub-short">Rent for months, stay for nights, or buy to own.</p>
      </div>
      <HubDoors doors={doors} />
      <footer className="hub-foot">
        <span className="hub-copy">© {new Date().getFullYear()} CribSpot Kenya</span>
        <span className="flex gap-4 lg:gap-5">
          <Link href="/about">About</Link>
          <Link href="/contact">Contact</Link>
          <Link href="/terms">Terms</Link>
        </span>
      </footer>
    </div>
  );
}
