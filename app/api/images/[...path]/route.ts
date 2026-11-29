import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/guards";
import { readStorageFile, guessMimeFromExt } from "@/lib/storage/service";
import { fail, notFound, unauthorized } from "@/lib/utils/api-response";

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

  // Voter photos are public (search page); temp search uploads still need login
  if (storageKey.startsWith("temp/search/")) {
    const auth = await requireSession();
    if ("response" in auth) return unauthorized();
  }

  try {
    const buffer = await readStorageFile(storageKey);
    const mime = guessMimeFromExt(storageKey);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return notFound("Image not found");
  }
}
