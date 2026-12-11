// backend/src/lib/openapi/registry.ts — the single OpenAPI registry (T-012, E-1).
// Zod schemas registered here generate backend/openapi/openapi.json.
import { extendZodWithOpenApi, OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

export const bearerAuth = registry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "JWT",
  description: "The token returned by POST /api/auth/login (stored by the web app as `rk_token`).",
});

/** Legacy error body used by existing endpoints (`{ message, code? }`); E-7 applies to new endpoints. */
export const LegacyErrorSchema = registry.register(
  "LegacyError",
  z
    .object({
      message: z.string().openapi({ example: "Invalid credentials" }),
      code: z.string().optional().openapi({ example: "EMAIL_NOT_VERIFIED" }),
    })
    .openapi({ description: "Error body of existing (pre-E-7) endpoints." })
);

/** E-7 error envelope, returned by the global error handler and by new endpoints. */
export const ErrorEnvelopeSchema = registry.register(
  "ErrorEnvelope",
  z
    .object({
      error: z.object({
        code: z.string().openapi({ example: "INVALID_JSON" }),
        message: z.string(),
        details: z.unknown().optional(),
        requestId: z.string().openapi({ example: "4b8c7072-c388-4d66-82fd-6fa521288c20" }),
      }),
    })
    .openapi({ description: "Standard error envelope (E-7)." })
);

export { z };
