import { randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import {
  StorageDirs,
  getStorageRoot,
  isServerlessRuntime,
  resolveSafeStoragePath,
  toStorageKey,
} from "@/lib/storage/paths";
import {
  deleteObject,
  getObjectBuffer,
  isNeonObjectStorageConfigured,
  objectExists,
  putObject,
  ensureNeonBucket,
} from "@/lib/storage/neon-s3";

export type SavedObject = {
  absolutePath: string | null;
  storageKey: string;
  fileName: string;
};

async function ensureLocalDir(dir: string): Promise<void> {
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code)
        : "";
    // Read-only serverless FS — never crash callers (settings / search)
    if (code === "ENOENT" || code === "EACCES" || code === "EROFS") {
      console.warn(`[storage] skip mkdir ${dir}: ${code}`);
      return;
    }
    throw error;
  }
}

export async function ensureStorageLayout(): Promise<void> {
  if (isNeonObjectStorageConfigured()) {
    await ensureNeonBucket();
    // Durable objects live in Neon S3 — only create local scratch under /tmp
    if (isServerlessRuntime() || getStorageRoot().startsWith("/tmp")) {
      await ensureLocalDir(StorageDirs.temp());
      await ensureLocalDir(StorageDirs.searchTemp());
    } else {
      await ensureLocalDir(StorageDirs.temp());
      await ensureLocalDir(StorageDirs.searchTemp());
    }
    return;
  }

  if (isServerlessRuntime()) {
    // No Neon + serverless cannot persist files under /var/task
    await ensureLocalDir(StorageDirs.temp());
    await ensureLocalDir(StorageDirs.searchTemp());
    return;
  }

  const dirs = [
    getStorageRoot(),
    StorageDirs.pdfsOriginal(),
    StorageDirs.voterImages(),
    StorageDirs.voterThumbnails(),
    StorageDirs.voterFaces(),
    StorageDirs.imports(),
    StorageDirs.temp(),
    StorageDirs.searchTemp(),
  ];
  await Promise.all(dirs.map((d) => ensureLocalDir(d)));
}

function randomFileName(ext: string): string {
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, "").toLowerCase() || ".bin";
  const normalized = safeExt.startsWith(".") ? safeExt : `.${safeExt}`;
  return `${Date.now()}-${randomBytes(12).toString("hex")}${normalized}`;
}

function mimeForExt(extension: string): string {
  const ext = extension.toLowerCase().replace(/^\./, "");
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

async function saveLocal(
  dir: string,
  buffer: Buffer,
  extension: string
): Promise<SavedObject> {
  await ensureLocalDir(dir);
  const fileName = randomFileName(extension);
  const absolutePath = path.join(dir, fileName);
  await fs.writeFile(absolutePath, buffer);
  return {
    absolutePath,
    storageKey: toStorageKey(absolutePath),
    fileName,
  };
}

async function saveRemote(
  keyPrefix: string,
  buffer: Buffer,
  extension: string
): Promise<SavedObject> {
  const fileName = randomFileName(extension);
  const storageKey = `${keyPrefix.replace(/\/$/, "")}/${fileName}`;
  await putObject(storageKey, buffer, mimeForExt(extension));
  return { absolutePath: null, storageKey, fileName };
}

export async function saveBuffer(
  dir: string,
  buffer: Buffer,
  extension: string,
  remotePrefix?: string
): Promise<SavedObject> {
  if (isNeonObjectStorageConfigured() && remotePrefix) {
    return saveRemote(remotePrefix, buffer, extension);
  }
  return saveLocal(dir, buffer, extension);
}

export async function savePdf(buffer: Buffer, originalName: string) {
  const ext = path.extname(originalName) || ".pdf";
  return saveBuffer(StorageDirs.pdfsOriginal(), buffer, ext, "pdfs/original");
}

export async function saveVoterImage(buffer: Buffer, extension = ".jpg") {
  return saveBuffer(StorageDirs.voterImages(), buffer, extension, "voters/images");
}

export async function saveThumbnail(buffer: Buffer, extension = ".jpg") {
  return saveBuffer(
    StorageDirs.voterThumbnails(),
    buffer,
    extension,
    "voters/thumbnails"
  );
}

export async function saveTempSearchImage(buffer: Buffer, extension = ".jpg") {
  if (isNeonObjectStorageConfigured()) {
    return saveRemote("temp/search", buffer, extension);
  }
  return saveLocal(StorageDirs.searchTemp(), buffer, extension);
}

export async function readStorageFile(storageKey: string): Promise<Buffer> {
  if (isNeonObjectStorageConfigured()) {
    return getObjectBuffer(storageKey);
  }
  const absolute = resolveSafeStoragePath(storageKey);
  return fs.readFile(absolute);
}

/**
 * Materialize a stored object to a local temp path (for Python PDF processing).
 * On serverless this writes under /tmp.
 */
export async function materializeToTemp(
  storageKey: string,
  preferredName?: string
): Promise<string> {
  await ensureLocalDir(StorageDirs.temp());
  const base = preferredName || path.basename(storageKey) || "file.bin";
  const localPath = path.join(
    StorageDirs.temp(),
    `${Date.now()}-${randomBytes(6).toString("hex")}-${base}`
  );
  const buffer = await readStorageFile(storageKey);
  await fs.writeFile(localPath, buffer);
  return localPath;
}

export async function deleteStorageFile(storageKey: string): Promise<void> {
  if (isNeonObjectStorageConfigured()) {
    await deleteObject(storageKey);
    return;
  }
  try {
    const absolute = resolveSafeStoragePath(storageKey);
    await fs.unlink(absolute);
  } catch {
    // ignore
  }
}

export async function fileExists(storageKey: string): Promise<boolean> {
  if (isNeonObjectStorageConfigured()) {
    return objectExists(storageKey);
  }
  try {
    const absolute = resolveSafeStoragePath(storageKey);
    await fs.access(absolute);
    return true;
  } catch {
    return false;
  }
}

export function guessMimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

export function storageBackendLabel(): "neon" | "local" {
  return isNeonObjectStorageConfigured() ? "neon" : "local";
}
