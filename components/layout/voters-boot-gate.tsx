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

/**
 * Opens as soon as the voter list is ready (session cache = instant).
 * Photos load from the browser HTTP cache — not re-downloaded every search/refresh.
 */
export function VotersBootGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(() => readVotersCache("all") !== null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        await fetchVoterList();
        if (cancelled) return;
        setReady(true);
        void softRefreshList();
      } catch (e) {
        if (cancelled) return;
        // If we already opened from cache, keep UI up
        if (readVotersCache("all") !== null) {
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
