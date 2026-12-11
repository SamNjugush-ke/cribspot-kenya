#!/usr/bin/env node
// frontend/scripts/uat-proxy.js — W7-6 (T-130): LOCAL ONLY. One origin for the production-mode app during UAT:
//   /api, /uploads, /socket.io, /docs  →  the API (BACKEND_INTERNAL_URL, default http://localhost:4000)
//   everything else                    →  `next start` (WEB_INTERNAL_URL, default http://localhost:3001)
// so the ngrok tunnel on :3000 serves the web app, the API, websockets and the M-PESA callback together, without
// the dev-only rewrites (next.config.js keeps them out of production builds; api-mode:check guards that).
// No dependency: Node's http module, with websocket upgrades piped through.
"use strict";
const http = require("http");
const net = require("net");

const PORT = Number(process.env.UAT_PROXY_PORT || 3000);
const API = new URL(process.env.BACKEND_INTERNAL_URL || "http://localhost:4000");
const WEB = new URL(process.env.WEB_INTERNAL_URL || "http://localhost:3001");
const toApi = (url) => /^\/(api|uploads|socket\.io|docs)(\/|\?|$)/.test(url || "");

if (process.env.NODE_ENV === "production" && process.env.UAT_PROXY_ALLOW !== "1") {
  console.error("[uat-proxy] local UAT tool; refusing to run with NODE_ENV=production");
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const target = toApi(req.url) ? API : WEB;
  const headers = { ...req.headers, "x-forwarded-host": req.headers.host || "", "x-forwarded-proto": req.headers["x-forwarded-proto"] || "http" };
  const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
    res.end("Upstream not reachable");
  });
  req.pipe(up);
});

// WebSocket (Socket.IO) and HMR upgrades: raw TCP pipe after replaying the request head.
server.on("upgrade", (req, socket, head) => {
  const target = toApi(req.url) ? API : WEB;
  const up = net.connect(Number(target.port), target.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(lines.join("\r\n") + "\r\n\r\n");
    if (head && head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});

server.listen(PORT, () => console.log(`[uat-proxy] :${PORT} → web ${WEB.origin}, api ${API.origin}`));
