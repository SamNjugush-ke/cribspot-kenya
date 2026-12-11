// W4-B3 (moved to /rentals/search in W5 CF-2): the Rentals search page's own title and canonical URL (the page itself is client-rendered).
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Search rentals across Kenya",
  description: "Search houses, bedsitters and apartments for rent anywhere in Kenya by county, area, unit type, bedrooms and monthly budget.",
  alternates: { canonical: "/rentals/search" },
  openGraph: { url: "/rentals/search" },
};

export default function RentalsLayout({ children }: { children: ReactNode }) {
  return children;
}
