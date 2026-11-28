import { config } from "@/lib/config";
import { checkDatabaseConnection } from "@/lib/db/prisma";
import { faceHealth } from "@/lib/services/face-client";
import { getStats } from "@/lib/services/voters";
import { getStorageRoot } from "@/lib/storage/paths";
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
        ocr: { available: false, languages: config.ocrLanguages },
        pdf: { available: false },
      });
    }

    await ensureStorageLayout();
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
        ocr: { available: false, languages: config.ocrLanguages },
        pdf: { available: false },
      });
    }

    return ok({
      database: db,
      storage,
      storagePath: storage.path,
      stats,
      face: {
        available: Boolean(health?.deepface_available),
        model: health?.model ?? config.faceModel,
        detector: health?.detector ?? config.faceDetector,
        embeddingDim: health?.embedding_dim ?? 512,
        threshold: config.faceMatchThreshold,
        embedDuringImport: !config.skipFaceEmbeddings,
        serviceStatus: health?.status ?? "unavailable",
      },
      ocr: {
        available: Boolean(health?.ocr_available),
        languages: config.ocrLanguages,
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
