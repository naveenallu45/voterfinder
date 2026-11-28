"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatBytes } from "@/lib/utils/normalize";

type Job = {
  id: string;
  fileName: string;
  fileSizeBytes: string;
  totalPages: number;
  pagesProcessed: number;
  currentPage: number | null;
  totalRecordsDetected: number;
  recordsImported: number;
  recordsUpdated: number;
  recordsSkipped: number;
  recordsFailed: number;
  imagesExtracted: number;
  facesDetected: number;
  embeddingsGenerated: number;
  status: string;
  progressPercent: number;
  errorSummary: string | null;
};

const activeStatuses = new Set(["UPLOADED", "QUEUED", "PROCESSING"]);

function statusTone(status: string): "neutral" | "success" | "warning" | "danger" | "info" {
  switch (status) {
    case "COMPLETED":
      return "success";
    case "COMPLETED_WITH_ERRORS":
      return "warning";
    case "FAILED":
      return "danger";
    case "PROCESSING":
    case "QUEUED":
      return "info";
    default:
      return "neutral";
  }
}

export function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;

    async function poll() {
      try {
        const res = await fetch(`/api/import/${jobId}`);
        const json = await res.json();
        if (!cancelled && json.success) {
          setJob(json.data.job as Job);
        }
      } catch {
        // ignore transient poll errors
      }
    }

    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [jobId]);

  async function startImport() {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("pdf", file);
      const res = await fetch("/api/import", { method: "POST", body: form });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || "Upload failed");
      } else {
        setJobId(json.data.job.id);
        setJob(json.data.job);
      }
    } catch {
      setError("Unable to reach the server");
    } finally {
      setUploading(false);
    }
  }

  const done = job && !activeStatuses.has(job.status);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import PDF</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload your electoral roll PDF. Processing runs in the background.
        </p>
      </div>

      <div className="rounded-2xl border border-border bg-white p-5">
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/40 px-6 py-10 text-center">
          <FileUp className="mb-3 h-6 w-6 text-muted-foreground" />
          <span className="text-sm font-medium">
            {file ? file.name : "Choose a PDF file"}
          </span>
          <span className="mt-1 text-xs text-muted-foreground">
            Max size configured in environment (default 100 MB)
          </span>
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>
        <div className="mt-4 flex justify-end">
          <Button onClick={startImport} disabled={!file || uploading || Boolean(jobId && !done)}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Start Import
          </Button>
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {job ? (
        <div className="space-y-4 rounded-2xl border border-border bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{job.fileName}</h2>
              <p className="text-sm text-muted-foreground">
                {formatBytes(BigInt(job.fileSizeBytes || "0"))}
              </p>
            </div>
            <Badge tone={statusTone(job.status)}>{job.status.replaceAll("_", " ")}</Badge>
          </div>

          <div>
            <div className="mb-2 flex justify-between text-xs text-muted-foreground">
              <span>
                {job.pagesProcessed}/{job.totalPages || "?"} pages
                {job.currentPage ? ` · page ${job.currentPage}` : ""}
              </span>
              <span>{job.progressPercent}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${Math.min(100, Math.max(0, job.progressPercent))}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Detected", job.totalRecordsDetected],
              ["Imported", job.recordsImported],
              ["Updated", job.recordsUpdated],
              ["Failed", job.recordsFailed],
              ["Photos", job.imagesExtracted],
              ["Faces", job.facesDetected],
              ["Embeddings", job.embeddingsGenerated],
              ["Skipped", job.recordsSkipped],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-border bg-muted/40 px-3 py-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-lg font-semibold">{value}</p>
              </div>
            ))}
          </div>

          {job.errorSummary ? (
            <p className="text-sm text-red-700">{job.errorSummary}</p>
          ) : null}

          {done ? (
            <div className="flex flex-wrap gap-3 pt-2">
              <Link href="/">
                <Button>Go to Voter Finder</Button>
              </Link>
              <Link href={`/import-history?job=${job.id}`}>
                <Button variant="secondary">View import details</Button>
              </Link>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Processing… progress updates automatically.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
