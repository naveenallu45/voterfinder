"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, User } from "lucide-react";
import { CameraCapture } from "@/components/photo-search/camera-capture";
import { Badge } from "@/components/ui/badge";
import { formatSimilarity } from "@/lib/utils/normalize";
import { voterImageUrl } from "@/lib/utils/image-url";

type Match = {
  id: string;
  voterId: string | null;
  name: string | null;
  wardNumber: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  imagePath: string | null;
  similarity: number;
  confident?: boolean;
};

type Outcome =
  | { status: "ok"; matches: Match[]; warning: string; message?: string }
  | { status: "no_face" | "multiple_faces" | "error"; message: string }
  | { status: "no_match"; message: string; matches: Match[] };

export function PhotoSearchPage() {
  const [loading, setLoading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function search(file: File) {
    setLoading(true);
    setOutcome(null);
    try {
      const form = new FormData();
      form.append("photo", file);
      const res = await fetch("/api/photo-search", { method: "POST", body: form });
      const json = await res.json();
      if (!json.success) {
        setOutcome({ status: "error", message: json.error || "Search failed" });
      } else {
        setOutcome(json.data as Outcome);
      }
    } catch {
      setOutcome({ status: "error", message: "Unable to reach the server" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Photo Search</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Capture a face and find the closest matching voter records.
        </p>
      </div>

      <CameraCapture onConfirm={search} disabled={loading} />

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Analyzing face and searching…
        </div>
      ) : null}

      {outcome && outcome.status !== "ok" ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {"message" in outcome ? outcome.message : "No results"}
        </div>
      ) : null}

      {outcome?.status === "ok" ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-2xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p>{outcome.warning}</p>
              {outcome.message ? (
                <p className="mt-1 text-xs">{outcome.message}</p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-3">
            {outcome.matches.map((m) => {
              const src = voterImageUrl(m.imagePath, m.id);
              return (
                <article
                  key={m.id}
                  className="flex gap-4 rounded-2xl border border-border bg-white p-4"
                >
                  <div className="h-20 w-16 shrink-0 overflow-hidden rounded-xl border border-border bg-muted">
                    {src ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={src}
                        alt=""
                        className="h-full w-full object-cover"
                        loading="eager"
                        decoding="async"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-muted-foreground">
                        <User className="h-5 w-5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-base font-semibold capitalize">
                        <span className="font-medium text-muted-foreground">Name: </span>
                        {m.name || "Unnamed voter"}
                      </p>
                      <Badge tone={m.confident === false ? "warning" : "info"}>
                        {formatSimilarity(m.similarity)}
                        {m.confident === false ? " possible" : " match"}
                      </Badge>
                    </div>
                    <p className="truncate text-sm text-muted-foreground">
                      <span className="font-medium">Voter ID: </span>
                      {m.voterId || "—"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {m.wardNumber ? <span>Ward {m.wardNumber}</span> : null}
                      {m.houseNumber ? <span>H.No {m.houseNumber}</span> : null}
                      {m.age != null ? <span>Age {m.age}</span> : null}
                      {m.gender ? <span>{m.gender}</span> : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
