"use client";

import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import { readVotersCache, writeVotersCache } from "@/lib/utils/voter-list-cache";
import type { VoterCardData } from "@/components/voters/voter-card";

type SearchResponse = {
  success: boolean;
  data?: { items: VoterCardData[]; total: number };
  error?: string;
};

/**
 * Blocks the whole app UI until the voter list is in memory/cache.
 * Refresh with cache = instant open; first visit waits for the list.
 */
export function VotersBootGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(() => {
    const cached = readVotersCache("all");
    return cached !== null; // empty array still means "loaded"
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const cached = readVotersCache("all");
      if (cached !== null) {
        if (!cancelled) setReady(true);
        // Soft refresh in background — do not block UI
        void softRefresh();
        return;
      }

      try {
        const res = await fetch("/api/voters?q=&ward=");
        const json: SearchResponse = await res.json();
        if (cancelled) return;
        if (!json.success) {
          setError(json.error || "Failed to load voters");
          return;
        }
        writeVotersCache("all", json.data?.items || []);
        setReady(true);
      } catch {
        if (!cancelled) setError("Unable to reach the server");
      }
    }

    async function softRefresh() {
      try {
        const res = await fetch("/api/voters?q=&ward=");
        const json: SearchResponse = await res.json();
        if (!json.success || cancelled) return;
        writeVotersCache("all", json.data?.items || []);
      } catch {
        // ignore background failure
      }
    }

    void load();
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
          <p className="mt-1 text-sm text-muted-foreground">
            Loading voter list…
          </p>
        </div>
        <div
          className="h-1.5 w-40 overflow-hidden rounded-full bg-muted"
          aria-hidden
        >
          <div className="h-full w-1/2 animate-pulse rounded-full bg-primary/70" />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
