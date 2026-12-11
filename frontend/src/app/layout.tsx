import type { Metadata, Viewport } from "next";
import "./globals.css";
import LayoutShell from "./layout-shell";
import localFont from "next/font/local";

// D-28: Inter, self-hosted by next/font (downloaded at build time, served from this site).
const inter = localFont({ src: "./fonts/inter.woff2", weight: "100 900", display: "swap", variable: "--font-inter" });

const siteUrl = "https://cribspot.co.ke";
const siteName = "CribSpot Kenya";
const defaultTitle =
  "CribSpot Kenya | Houses, Bedsitters & Apartments for Rent";
const defaultDescription =
  "Find houses, bedsitters, apartments and rental properties across Kenya. Browse verified listings, compare rental options, or list your property on CribSpot Kenya.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),

  applicationName: siteName,
  title: {
    default: defaultTitle,
    template: `%s | ${siteName}`,
  },
  description: defaultDescription,

  keywords: [
    "CribSpot Kenya",
    "houses for rent in Kenya",
    "apartments for rent in Kenya",
    "bedsitters for rent in Kenya",
    "rental houses Kenya",
    "property listings Kenya",
    "houses to let Kenya",
    "list property Kenya",
    "rental marketplace Kenya",
  ],

  authors: [{ name: "CribSpot Kenya" }],
  creator: "CribSpot Kenya",
  publisher: "CribSpot Kenya",

  // T-050 (R-M10): no site-wide canonical or og:url (they pointed every page at the home page);
  // pages set their own. The default share image comes from app/opengraph-image.tsx.
  openGraph: {
    type: "website",
    locale: "en_KE",
    siteName,
    title: defaultTitle,
    description: defaultDescription,
  },

  twitter: {
    card: "summary_large_image",
    title: defaultTitle,
    description: defaultDescription,
  },

  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },

  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { url: "/favicon-192x192.png", type: "image/png", sizes: "192x192" },
    ],
    shortcut: "/favicon.ico",
    apple: { url: "/favicon-180x180.png", sizes: "180x180" },
  },

  manifest: "/manifest.json",

  category: "real estate",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#004AAD",
  // W5 CF-5: the on-screen keyboard resizes the layout, so the message box stays above it.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en-KE" className={inter.variable}>
      <body className="min-h-screen flex flex-col font-sans">
        {/* W7-5 (T-124): Google Analytics loads only after the visitor accepts analytics (LayoutShell). */}

        <LayoutShell>{children}</LayoutShell>
      </body>
    </html>
  );
}