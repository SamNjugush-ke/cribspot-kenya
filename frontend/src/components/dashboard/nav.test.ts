// Unit tests for the dashboard menus (W7e, A-65). Run: node --experimental-strip-types --test src/components/dashboard/nav.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { NAV, activeHref, allowed, flatNav, phoneTabs, visibleNav, type Access } from "./nav.ts";

const su: Access = { role: "SUPER_ADMIN", bnbOn: true, perms: { all: true, list: [] } };

test("the super admin sees every console item, Access control included", () => {
  const all = flatNav(NAV.SUPER_ADMIN).length;
  assert.equal(flatNav(visibleNav(su)).length, all);
  assert.ok(flatNav(visibleNav(su)).some((i) => i.label === "Access control"));
});

test("an admin with every permission still never sees Access control (SUPER_ADMIN_ONLY)", () => {
  const a: Access = { role: "ADMIN", bnbOn: true, perms: { all: true, list: [] } };
  assert.ok(!flatNav(visibleNav(a)).some((i) => i.label === "Access control"));
});

test("a permission-limited admin sees only permitted items, and a group only when one item is allowed", () => {
  const a: Access = { role: "ADMIN", bnbOn: true, perms: { all: false, list: ["MANAGE_USERS", "PROCESS_PAYOUTS"] } };
  const groups = visibleNav(a);
  const labels = flatNav(groups).map((i) => i.label);
  assert.ok(labels.includes("Users"));
  assert.ok(labels.includes("Withdrawals"));
  assert.ok(!labels.includes("Overview")); // needs VIEW_ANALYTICS
  assert.ok(!labels.includes("Ledger"));
  assert.ok(!groups.some((g) => g.heading === "Insights")); // nothing allowed under it
  assert.ok(groups.some((g) => g.heading === "Content")); // open items (no perms), as before W7e
});

test("permissions not yet loaded: console items with perms stay hidden (fail closed)", () => {
  assert.equal(allowed({ perms: ["MANAGE_USERS"] }, { role: "ADMIN", bnbOn: true, perms: null }), false);
  assert.equal(allowed({}, { role: "ADMIN", bnbOn: true, perms: null }), true);
});

test("BnB off hides the BnB group and BnB items for hosts and the console", () => {
  const host = flatNav(visibleNav({ role: "LISTER", bnbOn: false, perms: null })).map((i) => i.href);
  assert.ok(!host.includes("/dashboard/lister/stays"));
  assert.ok(!host.includes("/dashboard/lister/earnings"));
  assert.ok(host.includes("/dashboard/lister/billing"));
  const con = flatNav(visibleNav({ ...su, bnbOn: false })).map((i) => i.href);
  assert.ok(!con.some((h) => h.startsWith("/dashboard/super/bnb")));
});

test("phone tabs per role", () => {
  const tabs = (a: Access) => phoneTabs(a).map((i) => i.href);
  assert.deepEqual(tabs({ role: "RENTER", bnbOn: true, perms: null }), ["/dashboard/customer", "/dashboard/trips", "/dashboard/customer/saved", "/dashboard/messages"]);
  assert.deepEqual(tabs({ role: "LISTER", bnbOn: true, perms: null }), ["/dashboard/lister", "/dashboard/lister/reservations", "/dashboard/lister/listings", "/dashboard/messages"]);
  assert.deepEqual(tabs({ role: "EDITOR", bnbOn: true, perms: null }), ["/dashboard/editor", "/dashboard/editor/blogs", "/dashboard/editor/media", "/dashboard/editor/comments"]);
  assert.deepEqual(tabs({ role: "AGENT", bnbOn: true, perms: null }), ["/dashboard/agent", "/dashboard/messages", "/dashboard/messages/support", "/dashboard/agent/settings"]);
  const con = tabs(su);
  assert.equal(con.length, 4);
  assert.equal(con[0], "/dashboard/super");
});

test("the active item: exact match, else the longest prefix", () => {
  const items = flatNav(visibleNav(su));
  assert.equal(activeHref(items, "/dashboard/super/finance/ledger"), "/dashboard/super/finance/ledger");
  assert.equal(activeHref(items, "/dashboard/super/bnb/reservations/abc"), "/dashboard/super/bnb/reservations");
  assert.equal(activeHref(items, "/dashboard/super/bnb/x"), "/dashboard/super/bnb");
});

// Agent profile completeness (W7e): derived on the client from the existing profile fields.
import { profileCompleteness, agentStatusWords } from "./agentProfile.ts";

test("agent profile completeness counts filled fields and lists the missing ones", () => {
  assert.deepEqual(profileCompleteness(null), { percent: 0, missing: ["Display name", "Phone", "Where you work", "Daily fee", "WhatsApp", "About you"] });
  const half = profileCompleteness({ name: "Ann", phone: "254700000000", location: "Nairobi", dailyFee: null, whatsapp: "  ", bio: "" });
  assert.equal(half.percent, 50);
  assert.deepEqual(half.missing, ["Daily fee", "WhatsApp", "About you"]);
  assert.equal(profileCompleteness({ name: "A", phone: "1", location: "x", dailyFee: 0, whatsapp: "1", bio: "b" }).percent, 100);
  assert.equal(agentStatusWords({ status: "APPROVED" }).tone, "green");
  assert.equal(agentStatusWords({ status: "PENDING" }).label, "Waiting for review");
  assert.equal(agentStatusWords(null).label, "No profile yet");
});

test("Broadcasts needs SEND_ANNOUNCEMENTS (A-67): hidden from an admin without it, shown with it and to the super admin", () => {
  const without: Access = { role: "ADMIN", bnbOn: true, perms: { all: false, list: ["MANAGE_USERS"] } };
  const withIt: Access = { role: "ADMIN", bnbOn: true, perms: { all: false, list: ["SEND_ANNOUNCEMENTS"] } };
  const has = (a: Access) => flatNav(visibleNav(a)).some((i) => i.label === "Broadcasts");
  assert.equal(has(without), false);
  assert.equal(has(withIt), true);
  assert.equal(has(su), true);
});
