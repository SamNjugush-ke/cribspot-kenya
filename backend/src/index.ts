//backend/src/index.ts

import dotenv from "dotenv";
import { logger } from "./lib/logger";
import "dotenv/config";
import { env } from "./config/env"; // validates configuration first; refuses to start on invalid config

import http from "http";
import { createApp } from "./app";
import { expirePackages } from "./modules/allowances/expiry.service";
import { withAdvisoryLock } from "./lib/db/advisoryLock";
import { startSchedulers } from "./jobs/scheduler";
import { initSocket } from "./socket/server";
import { verifySmtp } from "./utils/mailer";

// Load environment variables
dotenv.config();

const PORT = env.PORT || 4000;


// Middleware and routers (see src/app.ts; order unchanged)
const app = createApp();

// Create HTTP server and attach Socket.IO
const server = http.createServer(app);
initSocket(server);

// Start server
server.listen(PORT, async () => {
  logger.info({ port: PORT }, "server listening");
  // one-off sweep at boot, under the same lock as the 15-minute sweep (T-014)
  await withAdvisoryLock("job:subscription-sweep", () => expirePackages());
  startSchedulers(); // cron jobs (expiry checks, reminders, etc.)
  logger.info("[scheduler] started");
  if (env.SMTP_VERIFY_ON_STARTUP === "true") {
    void verifySmtp().catch(() => false); // explicit, opt-in SMTP check (H-011)
  }
});

// Graceful shutdown
process.on("SIGINT", () => {
  logger.info("shutting down");
  server.close(() => process.exit(0));
});
