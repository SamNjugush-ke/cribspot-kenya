import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/rentals",
          "/stays",
          "/about",
          "/contact",
          "/terms",
          "/sale",
          "/pricing",
          "/list-property",
          "/blog",
        ],
        // W7-3 (T-122): workspaces and account pages, and search pages with filters (the plain search pages are
        // allowed and canonical; every filter combination would otherwise be crawled as a separate page).
        disallow: [
          "/rentals/search?",
          "/stays/search?",
          "/subscriptions",
          "/trips",
          "/host",
          "/dashboard",
          "/login",
          "/signup",
          "/forgot-password",
          "/reset-password",
          "/verify-email",
          "/api",
        ],
      },
    ],
    sitemap: "https://cribspot.co.ke/sitemap.xml",
    host: "https://cribspot.co.ke",
  };
}