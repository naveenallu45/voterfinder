-- Production ANN index for face search (cosine distance on L2-normalized ArcFace vectors)
CREATE INDEX IF NOT EXISTS "voters_face_embedding_hnsw_idx"
  ON "voters"
  USING hnsw (face_embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
