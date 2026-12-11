// Runs in every worker before test files are imported.
import { assertTestDatabase } from "./guard";

assertTestDatabase(process.env.DATABASE_URL);
