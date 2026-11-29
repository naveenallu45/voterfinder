import { prisma } from "@/lib/db/prisma";

const EMBEDDING_DIM = 512;

export function validateEmbedding(embedding: number[]): number[] {
  if (!Array.isArray(embedding) || embedding.length !== EMBEDDING_DIM) {
    throw new Error(
      `Invalid embedding dimension: expected ${EMBEDDING_DIM}, got ${embedding?.length ?? 0}`
    );
  }
  if (embedding.some((v) => typeof v !== "number" || !Number.isFinite(v))) {
    throw new Error("Embedding contains non-finite values");
  }
  return embedding;
}

/** L2-normalize so cosine search is stable across ArcFace outputs. */
export function l2Normalize(embedding: number[]): number[] {
  const valid = validateEmbedding(embedding);
  let sumSq = 0;
  for (const v of valid) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm < 1e-12) return valid;
  return valid.map((v) => v / norm);
}

export function embeddingToSqlLiteral(embedding: number[]): string {
  const valid = l2Normalize(embedding);
  return `[${valid.join(",")}]`;
}

export async function storeVoterEmbedding(
  voterId: string,
  embedding: number[]
): Promise<void> {
  const literal = embeddingToSqlLiteral(embedding);
  await prisma.$executeRawUnsafe(
    `UPDATE voters SET "face_embedding" = $1::vector, "faceStatus" = 'EMBEDDING_STORED', "faceError" = NULL, "updatedAt" = NOW() WHERE id = $2`,
    literal,
    voterId
  );
}

export type SimilarVoterRow = {
  id: string;
  voterId: string | null;
  name: string | null;
  wardNumber: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  imagePath: string | null;
  similarity: number;
};

/**
 * Cosine similarity search via pgvector.
 * distance = 1 - cosine_similarity for vector_cosine_ops / <=> operator.
 * Pass threshold=0 to return the raw top-K (caller decides cutoffs).
 */
export async function searchSimilarEmbeddings(
  embedding: number[],
  limit = 10,
  threshold = 0
): Promise<SimilarVoterRow[]> {
  const literal = embeddingToSqlLiteral(embedding);
  const rows = await prisma.$queryRawUnsafe<
    Array<{
      id: string;
      voterId: string | null;
      name: string | null;
      englishName: string | null;
      wardNumber: string | null;
      houseNumber: string | null;
      age: number | null;
      gender: string | null;
      imagePath: string | null;
      distance: number;
    }>
  >(
    `
    SELECT
      id,
      "voterId",
      name,
      "englishName",
      "wardNumber",
      "houseNumber",
      age,
      gender,
      "imagePath",
      (face_embedding <=> $1::vector) AS distance
    FROM voters
    WHERE face_embedding IS NOT NULL
    ORDER BY face_embedding <=> $1::vector
    LIMIT $2
    `,
    literal,
    limit
  );

  return rows
    .map((row) => ({
      id: row.id,
      voterId: row.voterId,
      // UI is English-first (AP rolls are Telugu, not Hindi)
      name: row.englishName || row.name,
      wardNumber: row.wardNumber,
      houseNumber: row.houseNumber,
      age: row.age,
      gender: row.gender,
      imagePath: row.imagePath,
      similarity: 1 - Number(row.distance),
    }))
    .filter((row) => row.similarity >= threshold);
}

export async function countEmbeddings(): Promise<number> {
  const result = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
    `SELECT COUNT(*)::bigint AS count FROM voters WHERE face_embedding IS NOT NULL`
  );
  return Number(result[0]?.count ?? 0);
}
