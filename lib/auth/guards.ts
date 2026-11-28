import { getSession, type SessionPayload } from "@/lib/auth/session";
import { unauthorized } from "@/lib/utils/api-response";

export async function requireSession(): Promise<
  { session: SessionPayload } | { response: Response }
> {
  const session = await getSession();
  if (!session) {
    return { response: unauthorized() };
  }
  return { session };
}
