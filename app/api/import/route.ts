import { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { requireSession } from "@/lib/auth/guards";
import { createImportJob, serializeImportJob } from "@/lib/services/import-jobs";
import { isPdfMagic, maxPdfBytes, sanitizeOriginalFileName } from "@/lib/validators/common";
import { rateLimit, clientIpFromHeaders } from "@/lib/auth/rate-limit";
import { fail, ok, serverError, unauthorized } from "@/lib/utils/api-response";
import { faceHealth } from "@/lib/services/face-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Allow long uploads / processing kickoff
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const auth = await requireSession();
    if ("response" in auth) return unauthorized();

    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }

    const ip = clientIpFromHeaders(request.headers);
    const limited = rateLimit(`import:${ip}`, 5, 10 * 60 * 1000);
    if (!limited.allowed) {
      return fail("Too many import requests. Please wait.", 429);
    }

    const health = await faceHealth();
    if (!health) {
      return fail(
        "Python processing service is unavailable. Start it on port 8001 before importing.",
        503
      );
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return fail(
        `Failed to read upload. PDF may exceed the server limit (configured ${config.maxPdfSizeMb} MB). Try a smaller file or raise MAX_PDF_SIZE_MB.`,
        413
      );
    }

    const file = form.get("pdf");
    if (!(file instanceof File)) {
      return fail("PDF file is required");
    }

    const name = sanitizeOriginalFileName(file.name || "voters.pdf");
    if (!name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      return fail("Only PDF files are accepted");
    }

    if (file.size > maxPdfBytes()) {
      return fail(`PDF exceeds ${config.maxPdfSizeMb} MB limit`);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isPdfMagic(buffer)) {
      return fail("Invalid PDF file (truncated upload or not a PDF)");
    }

    const job = await createImportJob({ buffer, fileName: name });
    return ok({ job: serializeImportJob(job) }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    return serverError(message);
  }
}
