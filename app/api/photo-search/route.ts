import { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { searchByPhoto } from "@/lib/services/photo-search";
import {
  ALLOWED_IMAGE_MIME,
  isImageMagic,
  maxImageBytes,
} from "@/lib/validators/common";
import { rateLimit, clientIpFromHeaders } from "@/lib/auth/rate-limit";
import { fail, ok, serverError } from "@/lib/utils/api-response";

export async function POST(request: NextRequest) {
  try {
    if (!config.hasDatabase) {
      return fail("DATABASE_URL is not configured", 503);
    }

    const ip = clientIpFromHeaders(request.headers);
    const limited = rateLimit(`photo-search:${ip}`, 30, 60_000);
    if (!limited.allowed) {
      return fail("Too many photo search requests. Please wait.", 429);
    }

    const form = await request.formData();
    const file = form.get("photo");
    if (!(file instanceof File)) {
      return fail("Photo file is required");
    }

    if (!ALLOWED_IMAGE_MIME.has(file.type) && file.type !== "") {
      return fail("Unsupported image type. Use JPG, PNG, or WEBP.");
    }

    if (file.size > maxImageBytes()) {
      return fail(`Image exceeds ${config.maxImageSizeMb} MB limit`);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isImageMagic(buffer)) {
      return fail("Invalid image file");
    }

    // Basic dimension check via face service happens during detect/embed
    const result = await searchByPhoto(buffer);
    return ok(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Photo search failed";
    return serverError(message);
  }
}
