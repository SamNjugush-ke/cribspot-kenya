// frontend/src/app/sale/page.tsx — For Sale, coming soon (W5 CF-2, A-52). A short page with a real
// "Notify me": the email joins the newsletter (double opt-in) tagged "for-sale". No listings yet.
import type { Metadata } from "next";
import Link from "next/link";
import { Home } from "lucide-react";
import { NotifyForm } from "@/components/sale/NotifyForm";

export const metadata: Metadata = {
  title: "Homes for sale — coming soon",
  description: "Houses and plots for sale are coming to CribSpot Kenya. Leave your email to be the first to know.",
  alternates: { canonical: "/sale" },
  openGraph: { url: "/sale" },
};

export default function SalePage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12 md:py-20">
      <span className="inline-flex items-center gap-2 rounded-full bg-accent px-3 py-1 text-sm font-semibold text-brand-blue">
        <Home className="h-4 w-4" aria-hidden /> For Sale · coming soon
      </span>
      <h1 className="mt-4 text-3xl font-bold tracking-tight md:text-4xl">Homes for sale are coming to CribSpot</h1>
      <p className="mt-3 text-lg text-foreground/85">Houses, apartments and plots to own, across Kenya. Leave your email and we will tell you as soon as the first homes for sale are listed.</p>
      <div className="mt-6 rounded-2xl border bg-white p-4 shadow-card md:p-6">
        <NotifyForm />
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        Looking for something now? Browse{" "}
        <Link href="/rentals" className="font-medium text-brand-blue underline">
          rentals
        </Link>{" "}
        or{" "}
        <Link href="/stays" className="font-medium text-brand-blue underline">
          BnB stays
        </Link>
        .
      </p>
    </div>
  );
}
