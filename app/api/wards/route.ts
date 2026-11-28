import { config } from "@/lib/config";
import { listWards } from "@/lib/services/voters";
import { fail, ok, serverError } from "@/lib/utils/api-response";

export async function GET() {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }
    const wards = await listWards();
    return ok(wards);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load wards";
    return serverError(message);
  }
}
