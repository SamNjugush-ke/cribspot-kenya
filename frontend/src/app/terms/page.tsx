// frontend/src/app/terms/page.tsx — Terms and conditions (W7f, A-66; public design of W7d).
// DRAFT FOR LEGAL REVIEW: this is a plain-English draft written for the owner's legal adviser to review before
// launch (CLAUDE.md §21). Figures (fee, release delay, minimum withdrawal, waiting periods, hold times) are read
// from GET /api/settings/public at run time and never typed into the text (SC-21).
import type { Metadata } from "next";
import { hubDisplay, hubText } from "@/components/hub/fonts";
import { TermsContent } from "@/components/legal/TermsContent";

export const metadata: Metadata = {
  alternates: { canonical: "/terms" },
  title: "Terms and conditions | CribSpot Kenya",
  description: "The terms for using CribSpot Kenya — rentals, BnB stays, payments, privacy and cookies.",
};

export default function TermsPage() {
  return (
    <div className={`lp-root ${hubDisplay.variable} ${hubText.variable}`}>
      <TermsContent />
    </div>
  );
}
