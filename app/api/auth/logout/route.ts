import { clearSessionCookie } from "@/lib/auth/session";
import { ok } from "@/lib/utils/api-response";

export async function POST() {
  await clearSessionCookie();
  return ok({ loggedOut: true });
}
