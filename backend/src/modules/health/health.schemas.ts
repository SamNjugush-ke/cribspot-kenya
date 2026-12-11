// backend/src/modules/health/health.schemas.ts — contract of GET /api/health (T-012 pilot).
import { registry, z } from "../../lib/openapi/registry";

export const ApiHealthResponse = registry.register(
  "ApiHealthResponse",
  z.object({
    ok: z.literal(true),
    uptime: z.number().openapi({ description: "Process uptime in seconds.", example: 3600.5 }),
    ts: z.string().openapi({ description: "Server time (ISO 8601, UTC).", example: "2026-11-18T12:00:00.000Z" }),
  })
);

registry.registerPath({
  method: "get",
  path: "/api/health",
  tags: ["Health"],
  summary: "API liveness",
  description: "Returns 200 while the API process is running. Does not check the database (see `GET /ready`).",
  responses: {
    200: { description: "The API is running.", content: { "application/json": { schema: ApiHealthResponse } } },
  },
});
