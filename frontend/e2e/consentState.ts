// W7-5 (T-124): e2e browsers start with the visitor's choice "Essential only", so the cookie banner does not cover
// the pages under test. e2e/consent.spec.ts checks the banner itself with a fresh browser.
export const ESSENTIAL = {
  cookies: [],
  origins: [{ origin: "http://localhost:3000", localStorage: [{ name: "cs_consent", value: "essential" }] }],
};
export const ANALYTICS = {
  cookies: [],
  origins: [{ origin: "http://localhost:3000", localStorage: [{ name: "cs_consent", value: "analytics" }] }],
};
