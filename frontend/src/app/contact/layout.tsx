// T-050 (R-M10): this route's own canonical URL and title (the page itself is client-rendered).
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Contact us",
  description: "Questions about CribSpot Kenya? Send us a message.",
  alternates: { canonical: "/contact" },
  openGraph: { url: "/contact" },
};

export default function RouteLayout({ children }: { children: ReactNode }) {
  return children;
}
