import { NextRequest } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { config } from "@/lib/config";
import { ensureAdminUser } from "@/lib/auth/bootstrap";
import { verifyPassword } from "@/lib/auth/password";
import { createSessionToken, setSessionCookie } from "@/lib/auth/session";
import { rateLimit, clientIpFromHeaders } from "@/lib/auth/rate-limit";
import { loginSchema } from "@/lib/validators/common";
import { fail, ok, serverError } from "@/lib/utils/api-response";

export async function POST(request: NextRequest) {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }
    if (!config.authSecret || config.authSecret.length < 16) {
      return fail("AUTH_SECRET is not configured", 503);
    }

    const ip = clientIpFromHeaders(request.headers);
    const limited = rateLimit(`login:${ip}`, 10, 15 * 60 * 1000);
    if (!limited.allowed) {
      return fail("Too many login attempts. Try again later.", 429);
    }

    const body = await request.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return fail("Invalid credentials payload", 400, parsed.error.flatten());
    }

    await ensureAdminUser();

    const user = await prisma.adminUser.findUnique({
      where: { username: parsed.data.username },
    });
    if (!user) {
      return fail("Invalid username or password", 401);
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      return fail("Invalid username or password", 401);
    }

    const token = await createSessionToken({
      sub: user.id,
      username: user.username,
    });
    await setSessionCookie(token);

    return ok({ username: user.username });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Login failed";
    return serverError(message);
  }
}
