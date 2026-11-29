import { config } from "@/lib/config";
import { checkDatabaseConnection } from "@/lib/db/prisma";
import { faceHealth } from "@/lib/services/face-client";
import { getStats } from "@/lib/services/voters";
import { getStorageRoot, isServerlessRuntime } from "@/lib/storage/paths";
import { isNeonObjectStorageConfigured } from "@/lib/storage/neon-s3";
import { ensureStorageLayout, storageBackendLabel } from "@/lib/storage/service";
import { ok, serverError } from "@/lib/utils/api-response";

function storageStatus() {
  const neon = isNeonObjectStorageConfigured();
  return {
    backend: storageBackendLabel(),
    path: neon
      ? `neon://${config.neonStorageBucket}`
      : getStorageRoot(),
    bucket: neon ? config.neonStorageBucket : null,
    neonConfigured: neon,
    serverless: isServerlessRuntime(),
    scratchPath: isServerlessRuntime() ? getStorageRoot() : null,
  };
}

export async function GET() {
  try {
    if (!config.hasDatabase) {
      return ok({
        database: { ok: false, message: "DATABASE_URL is not configured" },
        storage: storageStatus(),
        storagePath: storageStatus().path,
        stats: { voterCount: 0, wardCount: 0, photoCount: 0, embeddingCount: 0 },
        face: {
          available: false,
          model: config.faceModel,
          detector: config.faceDetector,
          threshold: config.faceMatchThreshold,
          embedDuringImport: !config.skipFaceEmbeddings,
        },
        ocr: {
          available: false,
          languages: config.ocrLanguages,
          note: "OCR runs on the face-service host (optional for text-based rolls).",
        },
        pdf: { available: false },
      });
    }

    // Never let local mkdir fail the whole settings page (Vercel /var/task)
    try {
      await ensureStorageLayout();
    } catch (error) {
      console.warn(
        "[settings] ensureStorageLayout:",
        error instanceof Error ? error.message : error
      );
    }

    const [db, health, stats] = await Promise.all([
      checkDatabaseConnection(),
      faceHealth(),
      getStats().catch(() => ({
        voterCount: 0,
        wardCount: 0,
        photoCount: 0,
        embeddingCount: 0,
      })),
    ]);

    const storage = storageStatus();
    const faceOk = Boolean(
      health &&
        ((health as { warmup_ready?: boolean }).warmup_ready ||
          health.status === "ok" ||
          health.deepface_available ||
          (health as { insightface_available?: boolean }).insightface_available)
    );

    if (!db.ok) {
      return ok({
        database: db,
        storage,
        storagePath: storage.path,
        stats: { voterCount: 0, wardCount: 0, photoCount: 0, embeddingCount: 0 },
        face: {
          available: false,
          model: config.faceModel,
          detector: config.faceDetector,
          threshold: config.faceMatchThreshold,
          embedDuringImport: !config.skipFaceEmbeddings,
        },
        ocr: {
          available: false,
          languages: config.ocrLanguages,
          note: "OCR runs on the face-service host (optional for text-based rolls).",
        },
        pdf: { available: false },
      });
    }

    const ocrAvailable = Boolean(health?.ocr_available);
    return ok({
      database: db,
      storage,
      storagePath: storage.path,
      stats,
      face: {
        available: faceOk,
        model: health?.model ?? config.faceModel,
        detector: health?.detector ?? config.faceDetector,
        embeddingDim: health?.embedding_dim ?? 512,
        threshold: config.faceMatchThreshold,
        embedDuringImport: !config.skipFaceEmbeddings,
        serviceStatus: health?.status ?? "unavailable",
        serviceUrl: config.faceServiceUrl || null,
        note: faceOk
          ? undefined
          : config.hasFaceServiceUrl
            ? "Face service unreachable — check FACE_SERVICE_URL and that face-service is running."
            : "Set FACE_SERVICE_URL to your Fly face-service HTTPS URL (required for photo search on Vercel).",
      },
      ocr: {
        available: ocrAvailable,
        languages: config.ocrLanguages,
        note: ocrAvailable
          ? "Tesseract/PaddleOCR ready on face-service host."
          : "Optional — text-based electoral PDFs do not need OCR. Install tesseract-ocr + tel on the face-service host if you import scanned image-only PDFs.",
      },
      pdf: {
        available: Boolean(health?.pdf_available),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Settings status failed";
    return serverError(message);
  }
}
