import { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { searchVoters } from "@/lib/services/voters";
import { voterSearchSchema } from "@/lib/validators/common";
import { fail, ok, serverError } from "@/lib/utils/api-response";

export async function GET(request: NextRequest) {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }

    const params = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsed = voterSearchSchema.safeParse(params);
    if (!parsed.success) {
      return fail("Invalid query parameters", 400, parsed.error.flatten());
    }

    const result = await searchVoters(parsed.data);
    return ok(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Search failed";
    return serverError(message);
  }
}
