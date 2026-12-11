"use client";

import { useEffect } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { adsAllowed } from "@/lib/ads";
import { useConsent } from "@/lib/consent";
import { ConsentBanner } from "@/components/site/ConsentBanner";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import AuthBootstrap from "@/components/auth/AuthBootstrap";
import { FeedbackHost } from "@/lib/feedback";
import { MobileBottomNav } from "@/components/site/MobileBottomNav";

export default function LayoutShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isDashboard = pathname?.startsWith("/dashboard");
  // W5 CF-2 (A-52): the hub at "/" fits the screen: it has its own one-line footer and no bottom navigation.
  const isHub = pathname === "/";
  // W7-5 (T-124): no analytics until the visitor accepts it. A-61 (W7c): ads on content pages load for everyone,
  // NON-personalised until "Accept all" (also after "Essential only"); the script waits until the choice is read.
  const consent = useConsent();
  const analytics = consent === "analytics";
  const ads = adsAllowed(pathname) && consent !== undefined;
  const nonPersonalised = analytics ? 0 : 1;
  const gaId = process.env.NEXT_PUBLIC_GA_ID;

  // T-056 (D-29): once loaded on a content page the AdSense script stays in memory, so pages
  // without ads are marked and any auto-placed ad is hidden there (globals.css).
  useEffect(() => {
    document.body.dataset.ads = ads ? "on" : "off";
  }, [ads]);

  // A-61: later ad requests follow a changed choice (AdSense reads this flag for each request).
  useEffect(() => {
    if (consent === undefined) return;
    const w = window as unknown as { adsbygoogle?: unknown[] & { requestNonPersonalizedAds?: number } };
    w.adsbygoogle = w.adsbygoogle || [];
    w.adsbygoogle.requestNonPersonalizedAds = nonPersonalised;
  }, [consent, nonPersonalised]);

  return (
    <>
      {/* W7-1 (WCAG 2.4.1): the first Tab stop skips the header and navigation. */}
      <a href="#main" className="sr-only z-[70] rounded-md bg-white px-3 py-2 font-medium text-brand-blue shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to main content
      </a>
      <AuthBootstrap />
      <FeedbackHost />
      <ConsentBanner />
      {analytics && gaId ? (
        <>
          <Script id="ga-src" strategy="afterInteractive" src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} />
          <Script id="ga-inline" strategy="afterInteractive">
            {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} window.gtag = gtag; gtag('js', new Date()); gtag('config', '${gaId}');`}
          </Script>
        </>
      ) : null}
      {ads && (
        <Script id="adsense-npa" strategy="afterInteractive">
          {`(window.adsbygoogle = window.adsbygoogle || []).requestNonPersonalizedAds = ${nonPersonalised};`}
        </Script>
      )}
      {ads && (
        <Script
          id="adsense-script"
          strategy="afterInteractive"
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6820149438274131"
          crossOrigin="anonymous"
        />
      )}
      {/* A-63 (W7c): the hub has its own header over the photos. */}
      {!isDashboard && !isHub && <Header />}
      {/* U-33: the dashboard shell has its own <main>; one main landmark per page. W7-2 (CLS): content pages are at least
          one screen tall, so the footer never sits in the first screen while data loads and then jumps away. */}
      {isDashboard ? <div className="flex-1">{children}</div> : <main id="main" tabIndex={-1} className={isHub ? "flex-1 outline-none" : "flex-1 min-h-[100svh] pb-16 outline-none md:pb-0"}>{children}</main>}
      {!isDashboard && !isHub && <Footer />}
      {!isDashboard && !isHub && <MobileBottomNav />}
    </>
  );
}
