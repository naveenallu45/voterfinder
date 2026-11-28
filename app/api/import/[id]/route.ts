import { config } from "@/lib/config";
import { getImportJob, serializeImportJob } from "@/lib/services/import-jobs";
import { fail, notFound, ok, serverError } from "@/lib/utils/api-response";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }
    const { id } = await params;
    const job = await getImportJob(id);
    if (!job) return notFound("Import job not found");
    return ok({
      job: serializeImportJob(job),
      errorCount: job._count.errors,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load import";
    return serverError(message);
  }
}
