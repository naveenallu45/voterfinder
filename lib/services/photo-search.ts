import { config } from "@/lib/config";
import { countEmbeddings, searchSimilarEmbeddings } from "@/lib/db/embeddings";
import { generateEmbedding } from "@/lib/services/face-client";
import { ensureStorageLayout, saveTempSearchImage, deleteStorageFile } from "@/lib/storage/service";

export type PhotoMatch = {
  id: string;
  voterId: string | null;
  name: string | null;
  wardNumber: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  imagePath: string | null;
  similarity: number;
  confident: boolean;
};

export type PhotoSearchOutcome =
  | {
      status: "ok";
      matches: PhotoMatch[];
      warning: string;
      message?: string;
    }
  | { status: "no_face"; message: string }
  | { status: "multiple_faces"; message: string }
  | { status: "no_match"; message: string; matches: PhotoMatch[] }
  | { status: "error"; message: string };

/** Soft floor for showing near-matches (electoral-roll vs live photo). */
const SHOW_FLOOR = 0.20;
/** Prefer a clear winner when absolute score is moderate. */
const MARGIN = 0.04;

function mergeRankings(
  a: Awaited<ReturnType<typeof searchSimilarEmbeddings>>,
  b: Awaited<ReturnType<typeof searchSimilarEmbeddings>>
) {
  const best = new Map<string, (typeof a)[number]>();
  for (const row of [...a, ...b]) {
    const prev = best.get(row.id);
    if (!prev || row.similarity > prev.similarity) {
      best.set(row.id, row);
    }
  }
  return [...best.values()].sort((x, y) => y.similarity - x.similarity);
}

export async function searchByPhoto(imageBuffer: Buffer): Promise<PhotoSearchOutcome> {
  // Durable search photos go to Neon S3; skip local mkdir on Vercel.
  if (config.keepSearchPhotos) {
    try {
      await ensureStorageLayout();
    } catch {
      // Non-fatal — embedding search does not require local disk
    }
  }

  let tempKey: string | null = null;
  try {
    if (config.keepSearchPhotos) {
      const saved = await saveTempSearchImage(imageBuffer, ".jpg");
      tempKey = saved.storageKey;
    }

    const embedResult = await generateEmbedding(imageBuffer);
    if (!embedResult.ok) {
      return { status: "error", message: embedResult.error };
    }

    const { data } = embedResult;
    if (data.face_count === 0 || data.error === "no_face") {
      return {
        status: "no_face",
        message: "No face detected. Please capture a clear, front-facing photo of one person.",
      };
    }
    if (data.face_count > 1 || data.error === "multiple_faces") {
      return {
        status: "multiple_faces",
        message: "Multiple faces detected. Please use a photo containing only one person.",
      };
    }
    if (!data.embedding) {
      return {
        status: "error",
        message: data.error || "Failed to generate face embedding",
      };
    }

    const indexed = await countEmbeddings();
    if (indexed === 0) {
      return {
        status: "no_match",
        message:
          "No face embeddings indexed yet. Open Settings and start face indexing, then try again.",
        matches: [],
      };
    }

    const threshold = config.faceMatchThreshold;
    // Parallel dual search (original + mirrored selfie) for speed
    const primaryPromise = searchSimilarEmbeddings(data.embedding, 12, 0);
    const flippedPromise =
      data.embedding_flipped && data.embedding_flipped.length === data.embedding.length
        ? searchSimilarEmbeddings(data.embedding_flipped, 12, 0)
        : Promise.resolve([] as Awaited<ReturnType<typeof searchSimilarEmbeddings>>);

    const [primaryRanked, flippedRanked] = await Promise.all([
      primaryPromise,
      flippedPromise,
    ]);
    const ranked =
      flippedRanked.length > 0
        ? mergeRankings(primaryRanked, flippedRanked).slice(0, 8)
        : primaryRanked.slice(0, 8);

    const best = ranked[0];
    const second = ranked[1];
    const bestSim = best?.similarity ?? 0;
    const secondSim = second?.similarity ?? 0;
    const marginOk = bestSim - secondSim >= MARGIN;

    const accepted = ranked.filter((row) => {
      if (row.similarity >= threshold) return true;
      if (row === best && row.similarity >= Math.min(threshold, 0.26) && marginOk) {
        return true;
      }
      return false;
    });

    const withFlags = (rows: typeof ranked, confidentCut: number): PhotoMatch[] =>
      rows.map((row) => ({
        ...row,
        confident: row.similarity >= confidentCut,
      }));

    if (accepted.length > 0) {
      return {
        status: "ok",
        matches: withFlags(accepted.slice(0, 5), threshold),
        warning:
          "Photo matches are suggestions only. Please verify the voter details manually.",
        message:
          bestSim < threshold
            ? `Best match ${(bestSim * 100).toFixed(0)}% (below ${Math.round(threshold * 100)}% threshold, but clearly ahead of other voters).`
            : undefined,
      };
    }

    const near = ranked.filter((row) => row.similarity >= SHOW_FLOOR).slice(0, 5);
    if (near.length > 0) {
      return {
        status: "ok",
        matches: withFlags(near, threshold),
        warning:
          "No high-confidence match. Showing closest voters — verify carefully against the roll photo.",
        message: `Best similarity ${(bestSim * 100).toFixed(0)}% (threshold ${Math.round(threshold * 100)}%). Face index: ${indexed} voters.`,
      };
    }

    return {
      status: "no_match",
      message: `No match at ${(SHOW_FLOOR * 100).toFixed(0)}% or higher. Best was ${(bestSim * 100).toFixed(0)}%. Use a front-facing photo; indexing may still be running (${indexed} faces ready).`,
      matches: [],
    };
  } finally {
    if (tempKey && !config.keepSearchPhotos) {
      await deleteStorageFile(tempKey);
    }
  }
}
