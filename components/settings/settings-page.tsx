"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Status = {
  database: { ok: boolean; message: string };
  storagePath: string;
  storage?: {
    backend: "neon" | "local";
    path: string;
    bucket: string | null;
    neonConfigured: boolean;
  };
  stats: {
    voterCount: number;
    wardCount: number;
    photoCount: number;
    embeddingCount: number;
  };
  face: {
    available: boolean;
    model: string;
    detector?: string;
    threshold: number;
    embeddingDim?: number;
    embedDuringImport?: boolean;
    serviceStatus?: string;
  };
  ocr: { available: boolean; languages: string; note?: string };
  pdf: { available: boolean };
};

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-medium text-foreground">{value}</span>
    </div>
  );
}

type BackfillStatus = {
  running?: boolean;
  processed?: number;
  stored?: number;
  failed?: number;
  skipped?: number;
  remaining?: number;
};

export function SettingsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [backfill, setBackfill] = useState<BackfillStatus | null>(null);
  const [backfillBusy, setBackfillBusy] = useState(false);

  const refresh = () => {
    fetch("/api/settings/status")
      .then((r) => r.json())
      .then((json) => {
        if (!json.success) setError(json.error || "Failed to load settings");
        else setStatus(json.data);
      })
      .catch(() => setError("Unable to reach the server"))
      .finally(() => setLoading(false));
    fetch("/api/embeddings/backfill")
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setBackfill(json.data);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (!backfill?.running) return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [backfill?.running]);

  async function startFaceIndexing(forceReindex = false) {
    setBackfillBusy(true);
    try {
      const res = await fetch("/api/embeddings/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceReindex }),
      });
      const json = await res.json();
      if (json.success) setBackfill(json.data);
      else setError(json.error || "Failed to start face indexing");
      refresh();
    } catch {
      setError("Unable to start face indexing");
    } finally {
      setBackfillBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading settings…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Production face stack stores display photos, thumbnails, and aligned 112×112
          face crops for ArcFace matching.
        </p>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {status ? (
        <div className="rounded-2xl border border-border bg-white px-5 py-2">
          <Row
            label="Database connection"
            value={
              <span className="inline-flex items-center gap-2">
                <Badge tone={status.database.ok ? "success" : "danger"}>
                  {status.database.ok ? "Connected" : "Unavailable"}
                </Badge>
                <span className="text-muted-foreground font-normal">
                  {status.database.message}
                </span>
              </span>
            }
          />
          <Row
            label="Object storage"
            value={
              <span className="inline-flex items-center gap-2">
                <Badge tone={status.storage?.neonConfigured ? "success" : "neutral"}>
                  {status.storage?.backend === "neon" ? "Neon" : "Local"}
                </Badge>
                <code className="text-xs font-normal">
                  {status.storage?.path || status.storagePath}
                </code>
              </span>
            }
          />
          {status.storage?.bucket ? (
            <Row label="Neon bucket" value={status.storage.bucket} />
          ) : null}
          <Row label="Voter records" value={status.stats.voterCount} />
          <Row label="Voter photographs" value={status.stats.photoCount} />
          <Row label="Wards" value={status.stats.wardCount} />
          <Row label="Face embeddings" value={status.stats.embeddingCount} />
          <Row
            label="Face indexing"
            value={
              <span className="inline-flex flex-col items-start gap-2 sm:items-end">
                <span className="inline-flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={backfillBusy || backfill?.running}
                    onClick={() => void startFaceIndexing(false)}
                  >
                    {backfill?.running || backfillBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Indexing…
                      </>
                    ) : (
                      "Start face indexing"
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={backfillBusy || backfill?.running}
                    onClick={() => void startFaceIndexing(true)}
                  >
                    Re-index all faces
                  </Button>
                </span>
                {backfill ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {backfill.running ? "Running — " : "Last — "}
                    stored {backfill.stored ?? 0}, failed {backfill.failed ?? 0},
                    skipped {backfill.skipped ?? 0}
                    {typeof backfill.remaining === "number"
                      ? `, remaining ~${backfill.remaining}`
                      : ""}
                  </span>
                ) : null}
              </span>
            }
          />
          <Row
            label="Face recognition model"
            value={`${status.face.model}${status.face.embeddingDim ? ` (${status.face.embeddingDim}-d)` : ""}`}
          />
          <Row label="Face detector" value={status.face.detector || "retinaface"} />
          <Row
            label="Embed faces during import"
            value={
              <Badge tone={status.face.embedDuringImport ? "success" : "warning"}>
                {status.face.embedDuringImport ? "On (production)" : "Off (fast import)"}
              </Badge>
            }
          />
          <Row
            label="Face search availability"
            value={
              <Badge tone={status.face.available ? "success" : "warning"}>
                {status.face.available ? "Available" : "Unavailable"}
              </Badge>
            }
          />
          <Row
            label="Face match threshold"
            value={`${(status.face.threshold * 100).toFixed(0)}%`}
          />
          <Row
            label="OCR availability"
            value={
              <span className="inline-flex flex-col items-end gap-1 text-right">
                <span className="inline-flex items-center gap-2">
                  <Badge tone={status.ocr.available ? "success" : "neutral"}>
                    {status.ocr.available ? "Available" : "Optional"}
                  </Badge>
                  <span className="font-normal text-muted-foreground">
                    {status.ocr.languages}
                  </span>
                </span>
                {status.ocr.note ? (
                  <span className="max-w-sm text-xs font-normal text-muted-foreground">
                    {status.ocr.note}
                  </span>
                ) : null}
              </span>
            }
          />
          <Row
            label="PDF processing availability"
            value={
              <Badge tone={status.pdf.available ? "success" : "warning"}>
                {status.pdf.available ? "Available" : "Unavailable"}
              </Badge>
            }
          />
        </div>
      ) : null}
    </div>
  );
}
