import path from "path";
import { config } from "@/lib/config";

/** Vercel / AWS Lambda: /var/task is read-only; only /tmp is writable. */
export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT ||
      process.env.VERCEL_ENV
  );
}

/**
 * Local scratch root. On serverless always use /tmp so mkdir never
 * tries /var/task/storage (ENOENT / EROFS).
 */
export function getStorageRoot(): string {
  if (isServerlessRuntime()) {
    const override = process.env.APP_STORAGE_PATH;
    if (override && path.isAbsolute(override) && override.startsWith("/tmp")) {
      return override;
    }
    return "/tmp/voterfinder-storage";
  }
  const root = config.storagePath;
  return path.isAbsolute(root) ? root : path.resolve(process.cwd(), root);
}

export function storageSubdir(...parts: string[]): string {
  return path.join(getStorageRoot(), ...parts);
}

export const StorageDirs = {
  pdfsOriginal: () => storageSubdir("pdfs", "original"),
  voterImages: () => storageSubdir("voters", "images"),
  voterThumbnails: () => storageSubdir("voters", "thumbnails"),
  /** Aligned 112×112 ArcFace crops */
  voterFaces: () => storageSubdir("voters", "faces"),
  imports: () => storageSubdir("imports"),
  temp: () => storageSubdir("temp"),
  searchTemp: () => storageSubdir("temp", "search"),
} as const;

/**
 * Resolve a relative storage key to an absolute path, preventing traversal.
 */
export function resolveSafeStoragePath(relativeKey: string): string {
  const root = getStorageRoot();
  const normalized = path.normalize(relativeKey).replace(/^(\.\.(\/|\\|$))+/, "");
  const absolute = path.resolve(root, normalized);
  if (!absolute.startsWith(root + path.sep) && absolute !== root) {
    throw new Error("Invalid storage path");
  }
  return absolute;
}

export function toStorageKey(absolutePath: string): string {
  const root = getStorageRoot();
  const rel = path.relative(root, absolutePath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path is outside storage root");
  }
  return rel.split(path.sep).join("/");
}
