import { z } from "zod";
import { config } from "@/lib/config";

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const voterSearchSchema = z.object({
  q: z.string().trim().max(200).optional().default(""),
  ward: z.string().trim().max(50).optional().default(""),
  /** Optional cap; omit / omit small values → return full list (no pagination). */
  limit: z.coerce.number().int().min(1).max(20000).optional(),
});

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});

export const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export const ALLOWED_IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

export function maxPdfBytes(): number {
  return config.maxPdfSizeMb * 1024 * 1024;
}

export function maxImageBytes(): number {
  return config.maxImageSizeMb * 1024 * 1024;
}

export function isPdfMagic(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString("utf8") === "%PDF-";
}

export function isImageMagic(buffer: Buffer): boolean {
  // JPEG
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }
  // PNG
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // WEBP (RIFF....WEBP)
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }
  return false;
}

export function sanitizeOriginalFileName(name: string): string {
  return name.replace(/[^\w.\-()\s]/g, "_").slice(0, 180);
}
