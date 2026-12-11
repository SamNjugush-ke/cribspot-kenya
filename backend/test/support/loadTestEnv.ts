import fs from "fs";
import path from "path";
import dotenv from "dotenv";

/** Reads backend/.env.test (gitignored). Values are never printed. */
export function loadTestEnv(): Record<string, string> {
  const file = path.resolve(__dirname, "..", "..", ".env.test");
  if (!fs.existsSync(file)) {
    throw new Error("[test-guard] backend/.env.test is missing; refusing to run tests.");
  }
  return dotenv.parse(fs.readFileSync(file));
}
