import { prisma } from "@/lib/db/prisma";
import { config } from "@/lib/config";
import { hashPassword } from "@/lib/auth/password";

let bootstrapped = false;

/**
 * Ensures the admin user exists and matches ADMIN_USERNAME / ADMIN_PASSWORD from .env.
 * Safe for a single-admin private deployment: password in .env is the source of truth.
 */
export async function ensureAdminUser(): Promise<void> {
  if (bootstrapped) return;
  if (!config.hasDatabase) return;

  const username = config.adminUsername;
  const password = config.adminPassword;
  if (!username || !password) return;

  try {
    const passwordHash = await hashPassword(password);
    const existing = await prisma.adminUser.findUnique({ where: { username } });

    if (!existing) {
      // Prefer updating a lone legacy admin row; otherwise create
      const anyAdmin = await prisma.adminUser.findFirst();
      if (anyAdmin) {
        await prisma.adminUser.update({
          where: { id: anyAdmin.id },
          data: { username, passwordHash },
        });
      } else {
        await prisma.adminUser.create({
          data: { username, passwordHash },
        });
      }
    } else {
      await prisma.adminUser.update({
        where: { id: existing.id },
        data: { passwordHash },
      });
    }

    bootstrapped = true;
  } catch {
    // Database may not be ready yet
  }
}
