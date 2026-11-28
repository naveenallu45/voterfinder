/**
 * Clear voter / import data for a clean production re-import.
 * Keeps AdminUser and AppSetting.
 * Also empties Neon Object Storage (voters/, pdfs/, temp/) when configured.
 *
 * Usage: node scripts/reset-voter-data.mjs
 *        node scripts/reset-voter-data.mjs --keep-storage
 */
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";

const require = createRequire(import.meta.url);

function loadEnv() {
  try {
    const fs = require("node:fs");
    const path = require("node:path");
    const envPath = path.resolve(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const eq = trimmed.indexOf("=");
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    // ignore
  }
}

loadEnv();

const keepStorage = process.argv.includes("--keep-storage");
const prisma = new PrismaClient();

function storageConfigured() {
  return Boolean(
    process.env.AWS_ACCESS_KEY_ID &&
      process.env.AWS_SECRET_ACCESS_KEY &&
      process.env.AWS_ENDPOINT_URL_S3 &&
      process.env.AWS_REGION &&
      (process.env.NEON_STORAGE_BUCKET || "voterfinderimages")
  );
}

async function emptyNeonBucket() {
  const bucket = process.env.NEON_STORAGE_BUCKET || "voterfinderimages";
  const s3 = new S3Client({
    region: process.env.AWS_REGION,
    endpoint: process.env.AWS_ENDPOINT_URL_S3,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
  });

  let deleted = 0;
  let token;
  for (;;) {
    const listed = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        MaxKeys: 1000,
        ContinuationToken: token,
      })
    );
    const contents = listed.Contents || [];
    if (contents.length) {
      const out = await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: contents.map((o) => ({ Key: o.Key })),
            Quiet: true,
          },
        })
      );
      const errs = out.Errors?.length || 0;
      deleted += contents.length - errs;
      if (errs) {
        console.warn(`Storage delete errors in batch: ${errs}`);
      }
      process.stdout.write(`\rStorage deleted: ${deleted}`);
    }
    if (!listed.IsTruncated) {
      // Confirm empty (list can lag / truncate mid-delete)
      const check = await s3.send(
        new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 })
      );
      if ((check.KeyCount || 0) === 0) break;
      token = undefined;
      continue;
    }
    token = listed.NextContinuationToken;
  }
  if (deleted) process.stdout.write("\n");
  return { bucket, deleted };
}

async function main() {
  console.log("Clearing voter data…");
  const errors = await prisma.importError.deleteMany({});
  const voters = await prisma.voter.deleteMany({});
  const wards = await prisma.ward.deleteMany({});
  const jobs = await prisma.importJob.deleteMany({});
  console.log(
    JSON.stringify(
      {
        importErrors: errors.count,
        voters: voters.count,
        wards: wards.count,
        importJobs: jobs.count,
      },
      null,
      2
    )
  );

  if (keepStorage) {
    console.log("Skipped Neon Object Storage (--keep-storage).");
  } else if (!storageConfigured()) {
    console.log("Neon Object Storage not configured — skipped.");
  } else {
    console.log("Emptying Neon Object Storage…");
    const result = await emptyNeonBucket();
    console.log(
      JSON.stringify(
        { storageBucket: result.bucket, objectsDeleted: result.deleted },
        null,
        2
      )
    );
  }

  console.log("Done. Re-import your PDF from /import (faces embed during import).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
