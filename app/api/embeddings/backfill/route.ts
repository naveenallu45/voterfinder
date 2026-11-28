import { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { ok, fail } from "@/lib/utils/api-response";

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

export async function GET() {
  try {
    const base = config.faceServiceUrl.replace(/\/$/, "");
    const res = await fetch(`${base}/embeddings/status`, {
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return fail("Face service unavailable", 503);
    return ok(body);
  } catch {
    return fail("Face service unreachable", 503);
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json().catch(() => ({}));
    const forceReindex = Boolean((payload as { forceReindex?: boolean }).forceReindex);
    const base = config.faceServiceUrl.replace(/\/$/, "");
    const res = await fetch(`${base}/embeddings/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        database_url: databaseUrlForPython(config.databaseUrl),
        storage_path: config.storagePath,
        batch_size: 40,
        force_reindex: forceReindex,
        neon_storage: {
          bucket: config.neonStorageBucket,
          endpoint: config.awsEndpointUrlS3 || null,
          region: config.awsRegion || null,
          access_key_id: config.awsAccessKeyId || null,
          secret_access_key: config.awsSecretAccessKey || null,
        },
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return fail(
        (body as { detail?: string }).detail || "Failed to start face indexing",
        res.status
      );
    }
    return ok(body);
  } catch (error) {
    return fail(
      error instanceof Error ? error.message : "Face service unreachable",
      503
    );
  }
}
