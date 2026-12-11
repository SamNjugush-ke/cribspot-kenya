// backend/src/modules/payments/mpesaCallback.schemas.ts — Daraja STK callback contract (T-021).
// Only the Daraja `Body.stkCallback` shape is accepted; the former simplified body
// (`providerRef`, `resultCode`) is rejected as malformed.
import { registry, z } from "../../lib/openapi/registry";

const MetadataItem = z.looseObject({
  Name: z.string(),
  Value: z.union([z.string(), z.number()]).optional(),
});

export const StkCallbackBodySchema = registry.register(
  "MpesaStkCallback",
  z
    .looseObject({
      Body: z.looseObject({
        stkCallback: z.looseObject({
          MerchantRequestID: z.string().min(1),
          CheckoutRequestID: z.string().min(1).openapi({ example: "ws_CO_191120261200001234" }),
          ResultCode: z.union([z.number().int(), z.string().regex(/^\d+$/)]).openapi({ example: 0 }),
          ResultDesc: z.string(),
          CallbackMetadata: z.looseObject({ Item: z.array(MetadataItem) }).optional(),
        }),
      }),
    })
    .openapi({ description: "Daraja STK Push result callback (Lipa na M-PESA Online)." })
);

export type StkCallbackBody = z.infer<typeof StkCallbackBodySchema>;

export const CallbackAckSchema = registry.register(
  "MpesaCallbackAck",
  z.object({ ResultCode: z.literal(0), ResultDesc: z.literal("Accepted") })
);

export const CallbackRejectSchema = registry.register(
  "MpesaCallbackReject",
  z.object({ ResultCode: z.literal(1), ResultDesc: z.string().openapi({ example: "Rejected: malformed callback" }) })
);

const responses = {
  200: {
    description:
      "Acknowledged (always, once the body is well-formed). The payment changes state only after the STK Query API confirms the result.",
    content: { "application/json": { schema: CallbackAckSchema } },
  },
  400: { description: "Malformed body (not the Daraja `Body.stkCallback` shape).", content: { "application/json": { schema: CallbackRejectSchema } } },
};

const description =
  "Called by Safaricom Daraja, not by clients. Rules (T-021): only the `Body.stkCallback` shape is accepted; every result is " +
  "confirmed with the STK Query API before a payment becomes SUCCESS; the callback `Amount` must equal the payment amount; " +
  "SUCCESS and the package activation happen in one transaction with a conditional update, so duplicate callbacks are no-ops; " +
  "if the STK Query API is unreachable the payment stays PENDING and a reconcile job asks again.";

registry.registerPath({
  method: "post",
  path: "/api/payments/mpesa/callback/{token}",
  tags: ["Payments (provider callbacks)"],
  summary: "M-PESA STK callback (secret token path)",
  description: description + " The `token` path segment must equal `MPESA_CALLBACK_TOKEN`; otherwise 404 and nothing is processed.",
  request: {
    params: z.object({ token: z.string().openapi({ description: "Secret callback token (MPESA_CALLBACK_TOKEN)." }) }),
    body: { required: true, content: { "application/json": { schema: StkCallbackBodySchema } } },
  },
  responses: { ...responses, 404: { description: "Unknown token: not processed." } },
});

for (const path of ["/api/payments/mpesa/callback", "/api/payments/lnm-callback"]) {
  registry.registerPath({
    method: "post",
    path,
    tags: ["Payments (provider callbacks)"],
    summary: "M-PESA STK callback (legacy path)",
    description:
      description +
      " Legacy path kept for callbacks registered before the token path; it is never trusted alone: a failure result " +
      "only fails the payment when the STK Query API confirms it.",
    deprecated: true,
    request: { body: { required: true, content: { "application/json": { schema: StkCallbackBodySchema } } } },
    responses,
  });
}
