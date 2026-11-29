"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { VoterCard, type VoterCardData } from "@/components/voters/voter-card";
import { rankVotersByQuery } from "@/lib/utils/fuzzy-name";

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
  const [liveQ, setLiveQ] = useState("");
  const [ward, setWard] = useState("all");
  const [wards, setWards] = useState<Ward[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pool, setPool] = useState<VoterCardData[] | null>(null);
  const [loadingPool, setLoadingPool] = useState(true);
  const requestId = useRef(0);

  // Auto-search as you type (no Enter needed); short debounce keeps typing smooth.
  useEffect(() => {
    const t = setTimeout(() => setLiveQ(q.trim()), 80);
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

  // Load full ward list once — search ranks client-side (no reload per keystroke).
  useEffect(() => {
    const id = ++requestId.current;
    setLoadingPool(true);
    setError(null);

    const params = new URLSearchParams({
      q: "",
      ward: ward === "all" ? "" : ward,
    });

    fetch(`/api/voters?${params}`)
      .then((r) => r.json())
      .then((json: SearchResponse) => {
        if (id !== requestId.current) return;
        if (!json.success) {
          setError(json.error || "Failed to load voters");
          setPool([]);
          return;
        }
        setPool(json.data?.items || []);
      })
      .catch(() => {
        if (id !== requestId.current) return;
        setError("Unable to reach the server");
        setPool([]);
      })
      .finally(() => {
        if (id === requestId.current) setLoadingPool(false);
      });
  }, [ward]);

  const filtered = useMemo(() => {
    if (!pool) return [];
    if (!liveQ) return pool;
    return rankVotersByQuery(pool, liveQ);
  }, [pool, liveQ]);

  const emptyDb = pool !== null && pool.length === 0 && ward === "all" && !error;
  const showInitialSpinner = loadingPool && pool === null;

  function applyNow(value?: string) {
    setLiveQ((value ?? q).trim());
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Voter Finder
        </h1>
      </div>

      <div className="rounded-2xl border border-border bg-white p-4 sm:p-5">
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            applyNow();
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder=""
              className="h-12 pl-10 text-base"
              aria-label="Search voters"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="search"
              inputMode="search"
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
        </form>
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
      ) : filtered.length === 0 && liveQ ? (
        <EmptyState
          icon={Search}
          title="No matching voters"
          description="Try a shorter name piece (allu, ram, navi) or voter ID."
        />
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>
              {filtered.length}{" "}
              {liveQ
                ? `result${filtered.length === 1 ? "" : "s"} for “${liveQ}”`
                : `voter${filtered.length === 1 ? "" : "s"}`}
            </span>
            {loadingPool ? (
              <span className="text-xs text-muted-foreground/70">updating…</span>
            ) : null}
          </div>
          <div
            className={`grid gap-3 sm:grid-cols-2 ${loadingPool ? "opacity-80" : ""}`}
          >
            {filtered.map((voter) => (
              <VoterCard key={voter.id} voter={voter} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
