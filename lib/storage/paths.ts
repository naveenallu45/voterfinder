import path from "path";
import { config } from "@/lib/config";

export function getStorageRoot(): string {
  const root = config.storagePath;
  return path.isAbsolute(root) ? root : path.resolve(process.cwd(), root);
}

export function storageSubdir(
  ...parts: string[]
): string {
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
