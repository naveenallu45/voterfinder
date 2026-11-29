"use client";

import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import { readVotersCache, writeVotersCache } from "@/lib/utils/voter-list-cache";
import { voterImageUrl } from "@/lib/utils/image-url";
import type { VoterCardData } from "@/components/voters/voter-card";

type SearchResponse = {
  success: boolean;
  data?: { items: VoterCardData[]; total: number };
  error?: string;
};

const IMAGE_CONCURRENCY = 20;

async function fetchVoterList(): Promise<VoterCardData[]> {
  const cached = readVotersCache("all");
  if (cached !== null) return cached;

  const res = await fetch("/api/voters?q=&ward=");
  const json: SearchResponse = await res.json();
  if (!json.success) {
    throw new Error(json.error || "Failed to load voters");
  }
  const items = json.data?.items || [];
  writeVotersCache("all", items);
  return items;
}

async function softRefreshList(): Promise<void> {
  try {
    const res = await fetch("/api/voters?q=&ward=");
    const json: SearchResponse = await res.json();
    if (!json.success) return;
    writeVotersCache("all", json.data?.items || []);
  } catch {
    // ignore
  }
}

function collectImageUrls(items: VoterCardData[]): string[] {
  const urls: string[] = [];
  for (const v of items) {
    const url = voterImageUrl(v.imagePath, v.id);
    if (url) urls.push(url);
  }
  return urls;
}

/** Warm browser cache for every voter photo before opening the app. */
async function preloadImages(
  urls: string[],
  onProgress: (done: number, total: number) => void
): Promise<void> {
  if (!urls.length) {
    onProgress(0, 0);
    return;
  }

  let next = 0;
  let done = 0;
  const total = urls.length;
  onProgress(0, total);

  async function worker() {
    while (next < urls.length) {
      const url = urls[next++]!;
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = url;
      });
      done += 1;
      onProgress(done, total);
    }
  }

  const workers = Array.from(
    { length: Math.min(IMAGE_CONCURRENCY, urls.length) },
    () => worker()
  );
  await Promise.all(workers);
}

/**
 * Blocks the whole app until the full voter list AND photos are ready.
 */
export function VotersBootGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading voter list…");
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        setStatus("Loading voter list…");
        setProgress({ done: 0, total: 0 });
        const items = await fetchVoterList();
        if (cancelled) return;

        const urls = collectImageUrls(items);
        setStatus(
          urls.length
            ? `Loading photos…`
            : "Preparing…"
        );

        await preloadImages(urls, (done, total) => {
          if (cancelled) return;
          setProgress({ done, total });
          if (total > 0) {
            setStatus(`Loading photos… ${done}/${total}`);
          }
        });
        if (cancelled) return;

        // Keep list fresh without blocking
        void softRefreshList();
        setReady(true);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Unable to reach the server");
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#fafafa] px-6 text-center">
        <Users className="h-10 w-10 text-muted-foreground" />
        <p className="text-base font-medium text-foreground">Couldn’t open Voter Finder</p>
        <p className="max-w-sm text-sm text-muted-foreground">{error}</p>
        <button
          type="button"
          className="rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
      </div>
    );
  }

  if (!ready) {
    const pct =
      progress.total > 0
        ? Math.min(100, Math.round((progress.done / progress.total) * 100))
        : 0;

    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#fafafa] px-6">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Users className="h-7 w-7 animate-pulse" />
        </div>
        <div className="text-center">
          <p className="text-base font-semibold tracking-tight text-foreground">
            Voter Finder
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{status}</p>
        </div>
        <div className="w-56 space-y-2">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-150"
              style={{
                width: progress.total > 0 ? `${pct}%` : "40%",
                ...(progress.total === 0
                  ? { animation: "pulse 1.2s ease-in-out infinite" }
                  : {}),
              }}
            />
          </div>
          {progress.total > 0 ? (
            <p className="text-center text-xs text-muted-foreground">{pct}%</p>
          ) : null}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
