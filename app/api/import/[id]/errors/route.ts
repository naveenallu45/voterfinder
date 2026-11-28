import { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { getImportErrors } from "@/lib/services/import-jobs";
import { paginationSchema } from "@/lib/validators/common";
import { fail, ok, serverError } from "@/lib/utils/api-response";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }
    const { id } = await params;
    const query = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsed = paginationSchema.safeParse(query);
    if (!parsed.success) {
      return fail("Invalid query parameters", 400, parsed.error.flatten());
    }
    const result = await getImportErrors(id, parsed.data.page, parsed.data.limit);
    return ok(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load errors";
    return serverError(message);
  }
}
