import { config } from "@/lib/config";
import { getVoterById } from "@/lib/services/voters";
import { fail, notFound, ok, serverError } from "@/lib/utils/api-response";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }
    const { id } = await params;
    const voter = await getVoterById(id);
    if (!voter) return notFound("Voter not found");
    return ok(voter);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load voter";
    return serverError(message);
  }
}
