import { defineConfig } from "vitest/config";
import { loadTestEnv } from "./test/support/loadTestEnv";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    env: loadTestEnv(),
    globalSetup: ["./test/support/globalSetup.ts"],
    setupFiles: ["./test/support/setup.ts"],
    pool: "forks",
    fileParallelism: false, // one shared test database
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
