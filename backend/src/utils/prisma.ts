// src/utils/prisma.ts
import "dotenv/config";
import { env } from "../config/env";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// Exported for session-level work that needs one dedicated connection (advisory locks, T-014).
export const pgPool = new Pool({
  connectionString: env.DATABASE_URL,
});

const adapter = new PrismaPg(pgPool);

const prisma = globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export default prisma;
