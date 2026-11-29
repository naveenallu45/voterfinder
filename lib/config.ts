function envOptional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

function envFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  get databaseUrl() {
    return envOptional("DATABASE_URL");
  },
  get hasDatabase() {
    return Boolean(process.env.DATABASE_URL?.trim());
  },
  get storagePath() {
    return envOptional("APP_STORAGE_PATH", "./storage");
  },
  /** Neon Object Storage bucket name */
  get neonStorageBucket() {
    return envOptional("NEON_STORAGE_BUCKET", "voterfinderimages");
  },
  get awsAccessKeyId() {
    return envOptional("AWS_ACCESS_KEY_ID");
  },
  get awsSecretAccessKey() {
    return envOptional("AWS_SECRET_ACCESS_KEY");
  },
  get awsEndpointUrlS3() {
    return envOptional("AWS_ENDPOINT_URL_S3");
  },
  get awsRegion() {
    return envOptional("AWS_REGION");
  },
  get maxPdfSizeMb() {
    return envInt("MAX_PDF_SIZE_MB", 100);
  },
  get maxImageSizeMb() {
    return envInt("MAX_IMAGE_SIZE_MB", 10);
  },
  get faceMatchThreshold() {
    // Production ArcFace+RetinaFace: same person typically ≥0.65–0.80
    return envFloat("FACE_MATCH_THRESHOLD", 0.65);
  },
  get faceModel() {
    return envOptional("FACE_MODEL", "ArcFace");
  },
  get faceDetector() {
    return envOptional("FACE_DETECTOR", "retinaface");
  },
  /** When false (production default), ArcFace runs during PDF import. */
  get skipFaceEmbeddings() {
    return envOptional("SKIP_FACE_EMBEDDINGS", "false").toLowerCase() === "true";
  },
  get faceServiceUrl() {
    const raw = envOptional("FACE_SERVICE_URL").trim();
    if (raw) return raw;
    // Local default only — Vercel / production must set FACE_SERVICE_URL (Fly HTTPS).
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
      return "";
    }
    return "http://127.0.0.1:8001";
  },
  get hasFaceServiceUrl() {
    return Boolean(this.faceServiceUrl.trim());
  },
  get ocrLanguages() {
    return envOptional("OCR_LANGUAGES", "eng,tel");
  },
  get authSecret() {
    return envOptional("AUTH_SECRET");
  },
  get adminUsername() {
    return envOptional("ADMIN_USERNAME", "admin");
  },
  get adminPassword() {
    return envOptional("ADMIN_PASSWORD");
  },
  get sessionMaxAgeHours() {
    return envInt("SESSION_MAX_AGE_HOURS", 12);
  },
  get keepSearchPhotos() {
    return envOptional("KEEP_SEARCH_PHOTOS", "false").toLowerCase() === "true";
  },
  get appName() {
    return envOptional("NEXT_PUBLIC_APP_NAME", "Voter Finder");
  },
};

export function requireAuthSecret(): string {
  const secret = config.authSecret;
  if (!secret || secret.length < 16) {
    throw new Error(
      "AUTH_SECRET is missing or too short. Set a random secret (openssl rand -base64 32) in .env"
    );
  }
  return secret;
}
