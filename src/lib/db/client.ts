import { PrismaClient } from "@prisma/client";

/**
 * Sector 1 — Database & Persistence
 * Singleton Prisma Client instance for Bestie AI.
 * Ensures connection pooling and avoids duplicate instances in development hot-reloading.
 */

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
