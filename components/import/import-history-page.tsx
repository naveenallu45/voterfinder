"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { History, Loader2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Job = {
  id: string;
  fileName: string;
  totalPages: number;
  totalRecordsDetected: number;
  recordsImported: number;
  recordsUpdated: number;
  recordsSkipped: number;
  recordsFailed: number;
  facesDetected: number;
  embeddingsGenerated: number;
  status: string;
  createdAt: string;
  completedAt: string | null;
};

type ErrorItem = {
  id: string;
  pageNumber: number | null;
  recordReference: string | null;
  errorMessage: string;
  createdAt: string;
};

function tone(status: string) {
  if (status === "COMPLETED") return "success" as const;
  if (status === "COMPLETED_WITH_ERRORS") return "warning" as const;
  if (status === "FAILED") return "danger" as const;
  if (status === "PROCESSING" || status === "QUEUED") return "info" as const;
  return "neutral" as const;
}

export function ImportHistoryPage() {
  const searchParams = useSearchParams();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(searchParams.get("job"));
  const [errors, setErrors] = useState<ErrorItem[]>([]);

  useEffect(() => {
    setLoading(true);
    fetch("/api/import/history")
      .then((r) => r.json())
      .then((json) => {
        if (!json.success) setError(json.error || "Failed to load history");
        else setJobs(json.data.items || []);
      })
      .catch(() => setError("Unable to reach the server"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selected) {
      setErrors([]);
      return;
    }
    fetch(`/api/import/${selected}/errors?limit=50`)
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setErrors(json.data.items || []);
      })
      .catch(() => undefined);
  }, [selected]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading import history…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import History</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Real import jobs from your database.
        </p>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {jobs.length === 0 ? (
        <EmptyState
          icon={History}
          title="No imports yet."
          description="Upload a voter PDF to begin extracting records."
          actionHref="/import"
          actionLabel="Import PDF"
        />
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => (
            <button
              key={job.id}
              type="button"
              onClick={() => setSelected(job.id === selected ? null : job.id)}
              className="w-full rounded-2xl border border-border bg-white p-4 text-left transition hover:border-gray-300"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{job.fileName}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {new Date(job.createdAt).toLocaleString()}
                  </p>
                </div>
                <Badge tone={tone(job.status)}>{job.status.replaceAll("_", " ")}</Badge>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                <span>Pages {job.totalPages}</span>
                <span>Detected {job.totalRecordsDetected}</span>
                <span>Imported {job.recordsImported}</span>
                <span>Updated {job.recordsUpdated}</span>
                <span>Skipped {job.recordsSkipped}</span>
                <span>Failed {job.recordsFailed}</span>
                <span>Faces {job.facesDetected}</span>
                <span>Embeddings {job.embeddingsGenerated}</span>
              </div>

              {selected === job.id ? (
                <div className="mt-4 space-y-3 border-t border-border pt-4">
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/api/import/${job.id}`} onClick={(e) => e.stopPropagation()}>
                      {/* keep navigation in-app */}
                    </Link>
                    <Link href="/import">
                      <Button size="sm" variant="secondary">
                        New import
                      </Button>
                    </Link>
                  </div>
                  <div>
                    <p className="mb-2 text-sm font-medium">Errors</p>
                    {errors.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No errors recorded.</p>
                    ) : (
                      <ul className="space-y-2">
                        {errors.map((err) => (
                          <li
                            key={err.id}
                            className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm"
                          >
                            <p>{err.errorMessage}</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {err.pageNumber != null ? `Page ${err.pageNumber}` : "—"}
                              {err.recordReference ? ` · ${err.recordReference}` : ""}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ) : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
