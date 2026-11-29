import { config } from "@/lib/config";

export type FaceDetectResult = {
  face_count: number;
  faces: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    confidence?: number;
  }>;
};

export type FaceEmbedResult = {
  face_count: number;
  embedding: number[] | null;
  /** Optional second vector from horizontally flipped frame (selfie vs roll). */
  embedding_flipped?: number[] | null;
  mirrored?: boolean;
  model: string;
  embedding_dim: number;
  error?: string;
};

export type FaceCompareResult = {
  similarity: number;
  distance: number;
};

export type FaceHealth = {
  status: string;
  model: string;
  detector?: string;
  embedding_dim: number;
  min_face_confidence?: number;
  min_face_size?: number;
  deepface_available: boolean;
  ocr_available: boolean;
  pdf_available: boolean;
  detail?: string;
};

async function faceFetch<T>(
  path: string,
  init?: RequestInit
): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  const base = config.faceServiceUrl.replace(/\/$/, "");
  if (!base) {
    return {
      ok: false,
      error:
        "FACE_SERVICE_URL is not set. Deploy face-service (Fly) and set FACE_SERVICE_URL to its HTTPS URL (e.g. https://voterfinder-face.fly.dev) in Vercel env.",
      status: 503,
    };
  }
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(120_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: (body as { detail?: string; error?: string }).detail
          || (body as { error?: string }).error
          || `Face service error (${res.status})`,
        status: res.status,
      };
    }
    return { ok: true, data: body as T };
  } catch (error) {
    const raw =
      error instanceof Error ? error.message : "Face service unreachable";
    const hint =
      /127\.0\.0\.1|localhost/i.test(base)
        ? ` Face service at ${base} is unreachable — start it locally (npm run face-service) or set FACE_SERVICE_URL to your Fly HTTPS URL for production.`
        : ` Cannot reach FACE_SERVICE_URL (${base}). Check the face-service is deployed and healthy.`;
    return { ok: false, error: `${raw}.${hint}`, status: 503 };
  }
}

export async function faceHealth(): Promise<FaceHealth | null> {
  const result = await faceFetch<FaceHealth>("/health");
  if (!result.ok) return null;
  return result.data;
}

export async function detectFaces(imageBytes: Buffer): Promise<
  | { ok: true; data: FaceDetectResult }
  | { ok: false; error: string }
> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(imageBytes)], { type: "image/jpeg" }),
    "photo.jpg"
  );
  const result = await faceFetch<FaceDetectResult>("/detect", {
    method: "POST",
    body: form,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data };
}

export async function generateEmbedding(imageBytes: Buffer): Promise<
  | { ok: true; data: FaceEmbedResult }
  | { ok: false; error: string }
> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(imageBytes)], { type: "image/jpeg" }),
    "photo.jpg"
  );
  const result = await faceFetch<FaceEmbedResult>("/embed", {
    method: "POST",
    body: form,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data };
}

/** Strip Prisma-only query params that break psycopg2 */
function databaseUrlForPython(url: string): string {
  try {
    const u = new URL(url);
    for (const key of ["pgbouncer", "schema", "pool_timeout", "connection_limit"]) {
      u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return url;
  }
}

export async function processImportJobViaPython(
  jobId: string,
  opts: { storageKey?: string; pdfPath?: string }
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const result = await faceFetch<{ status: string; job_id: string }>("/import/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      job_id: jobId,
      // Prefer Neon key so remote face-service can download the PDF itself
      storage_key: opts.storageKey || null,
      pdf_path: opts.pdfPath || null,
      database_url: databaseUrlForPython(config.databaseUrl),
      storage_path: config.storagePath,
      face_model: config.faceModel,
      face_detector: config.faceDetector,
      ocr_languages: config.ocrLanguages,
      // Production: embed faces during import (SKIP_FACE_EMBEDDINGS=false)
      skip_face_embeddings: config.skipFaceEmbeddings,
      neon_storage: {
        bucket: config.neonStorageBucket,
        endpoint: config.awsEndpointUrlS3 || null,
        region: config.awsRegion || null,
        access_key_id: config.awsAccessKeyId || null,
        secret_access_key: config.awsSecretAccessKey || null,
      },
    }),
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data };
}
