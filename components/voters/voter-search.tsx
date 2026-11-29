"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { FileUp, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { VoterCard, type VoterCardData } from "@/components/voters/voter-card";

type Ward = {
  id: string;
  wardNumber: string;
  wardName: string | null;
  _count: { voters: number };
};

type SearchResponse = {
  success: boolean;
  data?: {
    items: VoterCardData[];
    total: number;
  };
  error?: string;
};

export function VoterSearch() {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [ward, setWard] = useState("all");
  const [wards, setWards] = useState<Ward[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SearchResponse["data"] | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [isPending, startTransition] = useTransition();
  const requestId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 140);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    fetch("/api/wards")
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setWards(json.data || []);
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setError(null);
    try {
      const params = new URLSearchParams({
        q: debouncedQ,
        ward: ward === "all" ? "" : ward,
      });
      const res = await fetch(`/api/voters?${params}`);
      const json: SearchResponse = await res.json();
      if (id !== requestId.current) return;
      if (!json.success) {
        setError(json.error || "Search failed");
        return;
      }
      startTransition(() => {
        setResult(json.data || null);
        setInitialLoading(false);
      });
    } catch {
      if (id !== requestId.current) return;
      setError("Unable to reach the server");
      setInitialLoading(false);
    }
  }, [debouncedQ, ward]);

  useEffect(() => {
    void load();
  }, [load]);

  const emptyDb = result && result.total === 0 && !debouncedQ && ward === "all";
  const showInitialSpinner = initialLoading && !result;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Voter Finder
        </h1>
      </div>

      <div className="rounded-2xl border border-border bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder=""
              className="h-12 pl-10 text-base"
              aria-label="Search voters"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <Select
            value={ward}
            onChange={(e) => setWard(e.target.value)}
            className="sm:w-48"
            aria-label="Filter by ward"
          >
            <option value="all">All wards</option>
            {wards.map((w) => (
              <option key={w.id} value={w.wardNumber}>
                Ward {w.wardNumber}
                {w.wardName ? ` — ${w.wardName}` : ""} ({w._count.voters})
              </option>
            ))}
          </Select>
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {showInitialSpinner ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          Loading voters…
        </div>
      ) : emptyDb ? (
        <EmptyState
          icon={FileUp}
          title="No voter records found."
          description="Upload your voter PDF to extract voter details and photographs."
          actionHref="/import"
          actionLabel="Import PDF"
        />
      ) : result && result.items.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching voters"
          description="Try a shorter name piece (allu, ram, navi) or voter ID."
        />
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>
              {result?.items.length ?? 0}{" "}
              {debouncedQ
                ? `result${(result?.items.length ?? 0) === 1 ? "" : "s"} for “${debouncedQ}”`
                : `voter${(result?.items.length ?? 0) === 1 ? "" : "s"}`}
            </span>
            {isPending ? (
              <span className="text-xs text-muted-foreground/70">updating…</span>
            ) : null}
          </div>
          <div
            className={`grid gap-3 sm:grid-cols-2 ${isPending ? "opacity-80" : ""}`}
          >
            {result?.items.map((voter) => (
              <VoterCard key={voter.id} voter={voter} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
