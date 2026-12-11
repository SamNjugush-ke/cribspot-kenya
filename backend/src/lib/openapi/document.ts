// backend/src/lib/openapi/document.ts — builds the OpenAPI 3.1 document from the registry (T-012).
import { OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { registry } from "./registry";

// Every module that registers schemas or paths is imported here.
import "../../modules/health/health.schemas";
import "../../modules/auth/auth.schemas";
import "../../modules/subscriptions/subscriptions.schemas";
import "../../modules/payments/mpesaCallback.schemas";
import "../../modules/properties/contactReveal.schemas";
import "../../modules/properties/property.schemas";
import "../../modules/payments/payments.schemas";
import "../../modules/messaging/messaging.schemas";
import "../../modules/docs/remaining.docs";
import "../../modules/allowances/allowance.schemas";
import "../../modules/coupons/coupon.schemas";
import "../../modules/stays/stay.schemas";
import "../../modules/stays/paymentMethods";
import "../../modules/stays/public.schemas";
import "../../modules/stays/reservation.schemas";
import "../../modules/stays/admin";
import "../../modules/settings/platformRules";
import "../../modules/fees/fees.service";
import "../../modules/finance/finance.routes";
import "../../modules/finance/wallet.routes";
import "../../modules/health/health.routes";
import "../../modules/analytics/events";
import "../../modules/me/myLists";

/** Swagger UI groups operations by these tags, in this order. */
const TAGS = [
  ["Auth", "Sign up, sign in, email confirmation and password reset."],
  ["Listings", "Rental listings: public search and detail, owner management, photos and masked lister contact (T-033)."],
  ["Packages", "Listing packages on sale and the lister's own allowances."],
  ["Payments", "M-PESA checkout and payment history."],
  ["Payments (provider callbacks)", "Safaricom Daraja STK callbacks (T-021); called by M-PESA, not by the web app."],
  ["Messages", "Direct messages, listing enquiries and announcements. Every route needs a signed-in user who is not banned or deactivated (T-046)."],
  ["Support", "Support tickets with attachments."],
  ["Favourites", "Saved listings."],
  ["Contact", "The public contact form."],
  ["Notifications", "In-app notifications and email announcements."],
  ["Blog", "Blog posts, tags, categories and comments."],
  ["Blog comments (legacy)", "Older comment endpoints kept for compatibility."],
  ["CMS media", "Images for the blog and site content (editors and admins)."],
  ["Agents", "Agent profiles and their approval."],
  ["Alerts", "New-listing alert subscriptions (double opt-in, D-34)."],
  ["Newsletter", "Newsletter subscriptions with double opt-in and unsubscribe (D-34)."],
  ["Settings", "Platform rules and limits (W5b, SC-21): the figures users see, and the super admin's editor."],
  ["Host wallet", "W6 (A-55): a host's earnings from bookings paid through CribSpot, payout methods and withdrawals."],
  ["Finance", "W6 (A-55): CribSpot's fee schedule, collections, suspense, refund queue, withdrawals, ledger and reconciliation. CribSpot revenue (4000 packages, 4100 fees) is always shown apart from guest funds held for hosts (1100, 2xxx)."],
  ["BnB: stays (public)", "BnB Stays search, detail, availability and price quotes (A-49). Approximate location only."],
  ["BnB: host listings", "BnB Stays (A-49): the host's stay listings, photos, publishing and featuring with BnB allowances. Needs `MANAGE_OWN_STAYS` (listers). 404 everywhere while BnB is off."],
  ["BnB: host payment methods", "How guests pay the host (A-49 §17.3): M-PESA Paybill, Till, Send Money and bank transfer (account numbers encrypted). Never public."],
  ["BnB: reservations", "Guests' reservations: request, payment reference, cancellation, refunds and disputes; gated payment instructions."],
  ["BnB: host reservations", "The host side of reservations: accept with a payment mode, decline, confirm or decline payments, cancel, no-show, payment outcome, disputes, and the derived \"taking bookings\" status."],
  ["BnB: admin", "BnB moderation: stays and host suspension, reservations, disputes, queues and settings (A-49 §17.7–§17.9)."],
  ["Coupons", "Coupon administration (§16.7): percentage or fixed discounts, plan and date limits, total and per-user limits."],
  ["Amenities", "The amenity list used by listings."],
  ["Users", "User lookup and the caller's own profile."],
  ["Admin: users", "User administration, roles, bans, passwords and impersonation (escalation-guarded, T-030)."],
  ["Admin: listings", "Listing moderation."],
  ["Admin: packages", "Granting, extending and resetting packages."],
  ["Admin: announcements", "Announcements by in-app message and email."],
  ["Admin: platform", "Settings, audit log and data exports."],
  ["Access control", "Role definitions and per-user permission overrides (RBAC)."],
  ["Analytics", "Platform statistics for admins."],
  ["Health", "API liveness."],
].map(([name, description]) => ({ name, description }));

/**
 * Deterministic: no `servers` entry (environment-specific; injected by /docs at serve time),
 * so the committed backend/openapi/openapi.json is identical on every machine.
 */
export function generateOpenApiDocument() {
  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: "3.1.0",
    info: {
      title: "CribSpot Kenya API",
      version: "1.0.0",
      description:
        "Contract-first API documentation generated from Zod schemas (E-1). Every mounted route is documented (A-41; `npm run openapi:coverage`). " +
        "Authentication: `Authorization: Bearer <token>` from POST /api/auth/login. New endpoints answer errors with the `ErrorEnvelope` " +
        "(`{ error: { code, message, requestId } }`); older endpoints keep their `{ message }` or `{ error }` bodies (SC-9). Every response carries `X-Request-Id`.",
    },
    tags: TAGS,
  });
}

export function serializeOpenApiDocument(): string {
  return JSON.stringify(generateOpenApiDocument(), null, 2) + "\n";
}
