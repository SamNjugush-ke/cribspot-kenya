// frontend/src/lib/services.ts — W7c (A-63): service availability for the hub and the site header.
// FOR_SALE_ENABLED is a code constant, not a platform setting: switching it on also needs the real For Sale
// pages (listings, search, detail), which do not exist yet, so there is nothing an admin could switch on.
// While false: the hub shows "Coming soon" on Own, the header shows "Soon" beside For Sale, and /sale stays the
// "Notify me" page. When For Sale ships, the same change turns the badge into a count and /sale into the real page.
export const FOR_SALE_ENABLED = false;
