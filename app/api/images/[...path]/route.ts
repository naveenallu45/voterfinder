import { NextRequest } from "next/server";
import { readStorageFile, guessMimeFromExt } from "@/lib/storage/service";
import { fail, notFound } from "@/lib/utils/api-response";

type Params = { params: Promise<{ path: string[] }> };

export async function GET(_request: NextRequest, { params }: Params) {
  const { path: parts } = await params;
  if (!parts?.length) return fail("Missing image path");

  // Only allow serving from voters/ and temp/search (never raw PDFs via this route)
  const storageKey = parts.join("/");
  if (
    !storageKey.startsWith("voters/") &&
    !storageKey.startsWith("temp/search/")
  ) {
    return fail("Forbidden path", 403);
  }

  try {
    const buffer = await readStorageFile(storageKey);
    const mime = guessMimeFromExt(storageKey);
    // Voter photos are stable — let the browser keep them so search/refresh
    // does not re-download every time.
    const cacheControl = storageKey.startsWith("voters/")
      ? "private, max-age=86400, stale-while-revalidate=604800"
      : "private, max-age=300";

    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return notFound("Image not found");
  }
}
