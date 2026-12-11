// Fail-closed guard: automated tests may only touch a LOCAL database whose name ends in "_test" (SC-3).
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export function assertTestDatabase(databaseUrl: string | undefined): void {
  if (!databaseUrl) {
    throw new Error("[test-guard] DATABASE_URL is not set; refusing to run tests.");
  }
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("[test-guard] DATABASE_URL is not a valid URL; refusing to run tests.");
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!dbName.endsWith("_test")) {
    throw new Error(`[test-guard] database "${dbName}" does not end in "_test"; refusing to run tests.`);
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`[test-guard] database host "${url.hostname}" is not localhost/127.0.0.1; refusing to run tests.`);
  }
}
