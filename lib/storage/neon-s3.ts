import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from "@aws-sdk/client-s3";
import { config } from "@/lib/config";

let client: S3Client | null = null;
let bucketEnsured = false;

export function isNeonObjectStorageConfigured(): boolean {
  return Boolean(
    config.awsAccessKeyId &&
      config.awsSecretAccessKey &&
      config.awsEndpointUrlS3 &&
      config.awsRegion &&
      config.neonStorageBucket
  );
}

export function getNeonBucket(): string {
  return config.neonStorageBucket || "voterfinderimages";
}

export function getS3Client(): S3Client {
  if (!isNeonObjectStorageConfigured()) {
    throw new Error("Neon Object Storage is not configured");
  }
  if (!client) {
    client = new S3Client({
      region: config.awsRegion,
      endpoint: config.awsEndpointUrlS3,
      credentials: {
        accessKeyId: config.awsAccessKeyId,
        secretAccessKey: config.awsSecretAccessKey,
      },
      forcePathStyle: true,
      // Avoid empty-body checksum issues on Neon/S3-compatible uploads
      requestChecksumCalculation: "WHEN_REQUIRED" as const,
    });
  }
  return client;
}

export async function ensureNeonBucket(): Promise<void> {
  if (bucketEnsured || !isNeonObjectStorageConfigured()) return;
  const s3 = getS3Client();
  const Bucket = getNeonBucket();
  try {
    await s3.send(new HeadBucketCommand({ Bucket }));
  } catch {
    try {
      await s3.send(new CreateBucketCommand({ Bucket }));
    } catch (error) {
      // Bucket may already exist from a race / console create
      const msg = error instanceof Error ? error.message : String(error);
      if (!/BucketAlreadyOwnedByYou|BucketAlreadyExists|409/i.test(msg)) {
        throw error;
      }
    }
  }
  bucketEnsured = true;
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType: string
): Promise<void> {
  await ensureNeonBucket();
  await getS3Client().send(
    new PutObjectCommand({
      Bucket: getNeonBucket(),
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
}

export async function getObjectBuffer(key: string): Promise<Buffer> {
  const res = await getS3Client().send(
    new GetObjectCommand({
      Bucket: getNeonBucket(),
      Key: key,
    })
  );
  const bytes = await res.Body?.transformToByteArray();
  if (!bytes) throw new Error(`Empty object: ${key}`);
  return Buffer.from(bytes);
}

export async function deleteObject(key: string): Promise<void> {
  try {
    await getS3Client().send(
      new DeleteObjectCommand({
        Bucket: getNeonBucket(),
        Key: key,
      })
    );
  } catch {
    // ignore
  }
}

export async function objectExists(key: string): Promise<boolean> {
  try {
    await getS3Client().send(
      new HeadObjectCommand({
        Bucket: getNeonBucket(),
        Key: key,
      })
    );
    return true;
  } catch {
    return false;
  }
}
