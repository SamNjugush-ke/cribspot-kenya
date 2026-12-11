// backend/src/app.ts
// createApp(): builds the Express app (middleware + routers) with no side effects.
// The middleware order deliberately mirrors the pre-W1 src/index.ts exactly,
// including the write limiters mounted after /api (R-H6, fixed in T-036).

import { warmRules } from "./modules/settings/platformRules";
import express from "express";
import { uploadsRoot } from "./lib/files/fileType";
import { env } from "./config/env";
import prisma from "./utils/prisma";
import { requestId } from "./lib/http/requestId";
import { remainingContracts } from "./lib/http/remainingContracts";
import { BNB_PREFIXES, requireBnb } from "./modules/stays/bnbFlag";
import { errorHandler } from "./lib/http/errors";
import { logger } from "./lib/logger";
import api from "./routes";
import cors from "cors";
import { corsOptions } from "./lib/http/cors";
import swaggerUi from "swagger-ui-express";
import fs from "fs";
import helmet from "helmet";
import { writeLimiter } from "./middlewares/rateLimit";
import { uploadUrlNormaliser } from "./lib/http/uploadUrls";
import path from "path";

/** Image types served inline from /uploads; anything else is sent as a download (T-013). */
const INLINE_UPLOAD_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".bmp", ".ico"]);

export type CreateAppOptions = {
  /** Directory served at /uploads (default: <cwd>/uploads). Tests pass a temporary directory. */
  uploadsDir?: string;
};

export function createApp(opts: CreateAppOptions = {}) {
  const app = express();
  const uploadsDir = opts.uploadsDir ?? uploadsRoot();
  app.disable("x-powered-by");

  const isProd = env.NODE_ENV === "production";

  // T-036: req.ip must be the real client. Production: exactly one proxy hop (nginx on the VM).
  // Locally: every loopback hop is trusted (ngrok agent → `next dev` proxy → API), so a visitor
  // through the tunnel keeps their own address. A forged X-Forwarded-For never wins: the client's
  // own entries sit left of the address the trusted proxy appended.
  app.set("trust proxy", trustProxySetting(env.NODE_ENV));

  // Request IDs first, so every response (including errors) carries X-Request-Id (T-011).
  app.use(requestId);

  // Security headers (T-013). The API serves JSON, so the CSP forbids everything;
  // /docs and /uploads adjust below. HSTS only in production (behind TLS).
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          "default-src": ["'none'"],
          "frame-ancestors": ["'none'"],
          "base-uri": ["'none'"],
          "form-action": ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: "same-site" },
      strictTransportSecurity: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    })
  );

  // CORS allow-list (src/lib/http/cors.ts): a disallowed origin gets 403 CORS_ORIGIN_DENIED, never 500.
  app.use(cors(corsOptions(env)));

  app.use(express.json());

  // T-022b (R-M24): own-origin upload URLs in JSON responses become relative /uploads/... paths.
  app.use("/api", uploadUrlNormaliser);
  // W5b (SC-21): rule checks read the cached platform rules synchronously; keep the cache fresh first.
  app.use("/api", warmRules);

  // Rate limits run BEFORE the routers (T-036; they were mounted after /api and never ran, R-H6).
  app.use("/api/properties", writeLimiter);
  app.use("/api/payments", writeLimiter);

  // A-49 (§17.9): every BnB route answers 404 while BnB is off.
  app.use(BNB_PREFIXES, requireBnb);

  // T-039f (R-H10): strict validation of the routes documented in modules/docs/remaining.docs.ts.
  app.use(remainingContracts);

  // All REST routes centralized here
  app.use("/api", api);

  // Health routes
  app.get("/health", (_req, res) => res.json({ ok: true }));
  // Readiness: the database must answer (T-011).
  app.get("/ready", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ ready: true });
    } catch (err) {
      logger.warn({ err, requestId: res.locals.requestId }, "readiness check failed");
      res.status(503).json({ ready: false });
    }
  });

  // Static file serving (uploads). URLs unchanged (SC-9). Images stay inline and loadable
  // from the web origin (CORP cross-origin); other types are downloads, never rendered (T-013).
  app.use(
    "/uploads",
    express.static(uploadsDir, {
      setHeaders(res, filePath) {
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; sandbox");
        // W7-2 (T-121): uploads are stored under a new random name each time and never overwritten, so browsers
        // and proxies may keep them for 30 days (ETag revalidation still applies).
        res.setHeader("Cache-Control", "public, max-age=2592000");
        if (!INLINE_UPLOAD_EXT.has(path.extname(filePath).toLowerCase())) {
          res.setHeader("Content-Disposition", "attachment");
        }
      },
    })
  );

  // API docs (E-5): the generated OpenAPI document (backend/openapi/openapi.json),
  // served in development and test; in production only when DOCS_PUBLIC=true.
  if (!isProd || env.DOCS_PUBLIC === "true") {
    const specPath = path.resolve(__dirname, "..", "openapi", "openapi.json");
    if (fs.existsSync(specPath)) {
      const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
      spec.servers = [{ url: env.PUBLIC_BASE_URL || `http://localhost:${env.PORT}` }];
      // Swagger UI needs its own scripts, inline styles and same-origin "Try it out" calls.
      app.use(
        "/docs",
        helmet.contentSecurityPolicy({
          useDefaults: false,
          directives: {
            "default-src": ["'self'"],
            "script-src": ["'self'"],
            "style-src": ["'self'", "'unsafe-inline'"],
            "img-src": ["'self'", "data:", "https:"],
            "connect-src": ["'self'"],
            "frame-ancestors": ["'none'"],
            "base-uri": ["'none'"],
            "form-action": ["'self'"],
          },
        })
      );
      app.get("/docs/openapi.json", (_req, res) => res.json(spec));
      app.use("/docs", swaggerUi.serve, swaggerUi.setup(spec, {
        swaggerOptions: { persistAuthorization: true }
      }));
    } else {
      logger.warn("OpenAPI document not found; /docs is disabled (run npm run openapi:generate)");
    }
  }

  // Global error handler, mounted last (T-011, E-7 envelope).
  app.use(errorHandler);

  return app;
}

export default createApp;

/** `trust proxy` for Express (T-036): one hop in production (nginx), loopback hops elsewhere. */
export function trustProxySetting(nodeEnv: string): number | string {
  return nodeEnv === "production" ? 1 : "loopback";
}
