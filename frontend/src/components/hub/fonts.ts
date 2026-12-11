import localFont from "next/font/local";

export const hubDisplay = localFont({
  src: "../../app/fonts/bricolage-grotesque.woff2",
  weight: "200 800",
  display: "swap",
  variable: "--font-hub-display"
});

export const hubText = localFont({
  src: "../../app/fonts/figtree.woff2",
  weight: "300 900",
  display: "swap",
  variable: "--font-hub-text"
});
