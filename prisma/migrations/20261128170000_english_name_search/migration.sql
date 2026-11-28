-- AlterTable
ALTER TABLE "voters" ADD COLUMN IF NOT EXISTS "englishName" TEXT;
ALTER TABLE "voters" ADD COLUMN IF NOT EXISTS "englishRelativeName" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "voters_englishName_idx" ON "voters"("englishName");
