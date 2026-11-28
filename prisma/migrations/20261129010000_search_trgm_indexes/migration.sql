-- Faster ILIKE / prefix name search on Neon (production)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "voters_englishName_trgm_idx"
  ON "voters" USING gin ("englishName" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "voters_name_trgm_idx"
  ON "voters" USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "voters_voterId_trgm_idx"
  ON "voters" USING gin ("voterId" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "voters_englishRelativeName_trgm_idx"
  ON "voters" USING gin ("englishRelativeName" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "voters_ward_englishName_idx"
  ON "voters" ("wardNumber", "englishName");
