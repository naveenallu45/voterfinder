import { PrismaClient } from "@prisma/client";
import { config } from "@/lib/config";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createClient() {
  if (!config.hasDatabase) {
    // Client still constructed so imports don't crash; queries will fail with a clear error.
    return new PrismaClient({
      datasources: {
        db: { url: "postgresql://invalid:invalid@localhost:5432/invalid" },
      },
    });
  }
  return new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export async function checkDatabaseConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!config.hasDatabase) {
    return {
      ok: false,
      message: "DATABASE_URL is not configured. Add it to your .env file.",
    };
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, message: "Connected" };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Unknown database error";
    return { ok: false, message: msg };
  }
}
