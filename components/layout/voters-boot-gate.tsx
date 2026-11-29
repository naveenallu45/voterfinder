"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { Users } from "lucide-react";
import {
  hasVotersCacheSync,
  readVotersCache,
  writeVotersCache,
} from "@/lib/utils/voter-list-cache";
import type { VoterCardData } from "@/components/voters/voter-card";

type SearchResponse = {
  success: boolean;
  data?: { items: VoterCardData[]; total: number };
  error?: string;
};

async function loadListFromNetwork(): Promise<VoterCardData[]> {
  const res = await fetch("/api/voters?q=&ward=");
  const json: SearchResponse = await res.json();
  if (!json.success) {
    throw new Error(json.error || "Failed to load voters");
  }
  const items = json.data?.items || [];
  await writeVotersCache("all", items);
  return items;
}

/**
 * Opens instantly on refresh when the list is already cached (IndexedDB).
 * Only the first visit (or cleared cache) shows the loading screen.
 */
export function VotersBootGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Before paint: if we already have a cache flag, open immediately (no splash).
  useLayoutEffect(() => {
    if (hasVotersCacheSync("all")) {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        const cached = await readVotersCache("all");
        if (cancelled) return;

        if (cached !== null) {
          setReady(true);
          // Quiet background refresh — never show splash again
          void loadListFromNetwork().catch(() => undefined);
          return;
        }

        await loadListFromNetwork();
        if (cancelled) return;
        setReady(true);
      } catch (e) {
        if (cancelled) return;
        if (hasVotersCacheSync("all")) {
          setReady(true);
          return;
        }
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
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#fafafa] px-6">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Users className="h-7 w-7 animate-pulse" />
        </div>
        <div className="text-center">
          <p className="text-base font-semibold tracking-tight text-foreground">
            Voter Finder
          </p>
          <p className="mt-1 text-sm text-muted-foreground">Loading voter list…</p>
        </div>
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full w-1/2 animate-pulse rounded-full bg-primary/70" />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
