import { getSession } from "@/lib/auth/session";
import { ok, unauthorized } from "@/lib/utils/api-response";

export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();
  return ok({ username: session.username, id: session.sub });
}
