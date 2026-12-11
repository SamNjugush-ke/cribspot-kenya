// W4-B3 (moved to /stays/search in W5 CF-2): the BnB Stays search page's own title and canonical URL (the page itself is client-rendered).
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Search BnB stays across Kenya",
  description: "Find places to stay for a few nights anywhere in Kenya: entire places, private rooms and more, with the total price for your dates.",
  alternates: { canonical: "/stays/search" },
  openGraph: { url: "/stays/search" },
};

export default function StaysLayout({ children }: { children: ReactNode }) {
  return children;
}
