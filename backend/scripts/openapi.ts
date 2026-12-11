// npm run openapi:generate  → writes openapi/openapi.json from the Zod registry.
// npm run openapi:check     → fails if the committed file differs from a fresh generation (drift guard).
import fs from "fs";
import path from "path";
import { serializeOpenApiDocument } from "../src/lib/openapi/document";

const file = path.resolve(__dirname, "..", "openapi", "openapi.json");
const mode = process.argv[2];
const generated = serializeOpenApiDocument();

if (mode === "generate") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, generated);
  const doc = JSON.parse(generated);
  const ops = Object.values(doc.paths ?? {}).reduce((n: number, p) => n + Object.keys(p as object).length, 0);
  console.log(`openapi:generate wrote openapi/openapi.json (${ops} operations).`);
} else if (mode === "check") {
  const committed = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : "";
  if (committed !== generated) {
    console.error("openapi:check FAILED — openapi/openapi.json is out of date. Run `npm run openapi:generate` and commit the result.");
    process.exit(1);
  }
  console.log("openapi:check OK — openapi/openapi.json matches the Zod schemas.");
} else {
  console.error("usage: openapi.ts generate|check");
  process.exit(2);
}
