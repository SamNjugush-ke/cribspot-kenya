import { ESSENTIAL } from "./e2e/consentState";
import { defineConfig, devices } from "@playwright/test";

// E2E smoke against localhost (T-005). The API runs on the TEST database
// (backend `npm run e2e:server`: guard → migrate → fixtures → server on :4100);
// the web app runs on :3000 (the only non-production origin the API's CORS allows)
// with its API base pointed at :4100. Both ports must be free.
const API = "http://localhost:4100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  // W7-5: start with the cookie choice "Essential only" (e2e/consentState.ts); consent.spec.ts tests the banner.
  use: { baseURL: "http://localhost:3000", trace: "off", storageState: ESSENTIAL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "npm --prefix ../backend run e2e:server",
      url: `${API}/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: "npx next dev -p 3000",
      url: "http://localhost:3000/login",
      reuseExistingServer: false,
      timeout: 300_000,
      // Default (cross-origin) mode, whatever .env.local says (single-origin mode is a local option, W1-17).
      env: { NEXT_PUBLIC_API_BASE: API, NEXT_PUBLIC_API_URL: API, NEXT_PUBLIC_API_SAME_ORIGIN: "false", BACKEND_INTERNAL_URL: API },
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
