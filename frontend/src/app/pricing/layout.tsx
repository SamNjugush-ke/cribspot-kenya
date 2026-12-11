// T-050 (R-M10): this route's own canonical URL and title (the page itself is client-rendered).
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Packages for listers",
  description: "Listing packages for landlords and agents on CribSpot Kenya.",
  alternates: { canonical: "/pricing" },
  openGraph: { url: "/pricing" },
};

export default function RouteLayout({ children }: { children: ReactNode }) {
  return children;
}
