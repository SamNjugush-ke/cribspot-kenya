// A fake Safaricom Daraja for the end-to-end tests only (W6): no network, no money. Listens on 127.0.0.1 and answers
// like Daraja — OAuth token, STK push (a CheckoutRequestID), STK Query (ResultCode 0) — and, like M-PESA, posts the
// result callback to the CallBackURL of the STK request (the token path) shortly after, for the amount requested.
// Started only by test/e2e/server.ts, after the fail-closed _test database guard.
import http from "http";
import type { AddressInfo } from "net";

export async function startFakeDaraja(): Promise<string> {
  let n = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (o: object) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(o));
      };
      if (req.url?.startsWith("/oauth/v1/generate")) return send({ access_token: "e2e-fake-token", expires_in: "3599" });
      if (req.url === "/mpesa/stkpushquery/v1/query") return send({ ResponseCode: "0", ResultCode: "0", ResultDesc: "The service request is processed successfully." });
      if (req.url === "/mpesa/stkpush/v1/processrequest") {
        const body = JSON.parse(raw || "{}") as { Amount?: number; CallBackURL?: string; PhoneNumber?: number };
        const id = `ws_CO_E2E_${Date.now()}_${++n}`;
        send({ MerchantRequestID: `m-${n}`, CheckoutRequestID: id, ResponseCode: "0", CustomerMessage: "Success. Request accepted for processing" });
        setTimeout(() => {
          const cb = JSON.stringify({
            Body: { stkCallback: { MerchantRequestID: `m-${n}`, CheckoutRequestID: id, ResultCode: 0, ResultDesc: "The service request is processed successfully.", CallbackMetadata: { Item: [{ Name: "Amount", Value: body.Amount }, { Name: "MpesaReceiptNumber", Value: `E2E${Date.now().toString(36).toUpperCase()}` }, { Name: "PhoneNumber", Value: body.PhoneNumber }] } } },
          });
          if (!body.CallBackURL) return;
          const u = new URL(body.CallBackURL);
          const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(cb) } });
          r.on("error", () => undefined);
          r.end(cb);
        }, 1500);
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
