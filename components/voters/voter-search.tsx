"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileUp, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { VoterCard, type VoterCardData } from "@/components/voters/voter-card";
import {
  buildSearchIndex,
  rankIndexedVoters,
  type SearchIndexEntry,
} from "@/lib/utils/fuzzy-name";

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

const FIRST_BATCH = 10;
const NEXT_BATCH = 20;

export function VoterSearch() {
  const [q, setQ] = useState("");
  const [ward, setWard] = useState("all");
  const [wards, setWards] = useState<Ward[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pool, setPool] = useState<VoterCardData[] | null>(null);
  const [index, setIndex] = useState<SearchIndexEntry<VoterCardData>[] | null>(
    null
  );
  const [loadingPool, setLoadingPool] = useState(true);
  const [visibleCount, setVisibleCount] = useState(FIRST_BATCH);
  const requestId = useRef(0);

  useEffect(() => {
    fetch("/api/wards")
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setWards(json.data || []);
      })
      .catch(() => undefined);
  }, []);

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
          setIndex([]);
          return;
        }
        const items = json.data?.items || [];
        // Build index off the critical path of setState when possible
        const built = buildSearchIndex(items);
        setPool(items);
        setIndex(built);
      })
      .catch(() => {
        if (id !== requestId.current) return;
        setError("Unable to reach the server");
        setPool([]);
        setIndex([]);
      })
      .finally(() => {
        if (id === requestId.current) setLoadingPool(false);
      });
  }, [ward]);

  const query = q.trim();

  // Sync rank — most relevant first, no debounce / transition delay
  const ranked = useMemo(() => {
    if (!pool) return [];
    if (!query) return pool;
    if (!index) return [];
    return rankIndexedVoters(index, query, 0);
  }, [pool, index, query]);

  // Instant top 10 before paint; then rAF-fill the rest aggressively
  useLayoutEffect(() => {
    setVisibleCount(Math.min(FIRST_BATCH, ranked.length || FIRST_BATCH));
  }, [ranked]);

  useEffect(() => {
    if (ranked.length <= FIRST_BATCH) return;
    let n = Math.min(FIRST_BATCH, ranked.length);
    let raf = 0;
    let cancelled = false;

    const pump = () => {
      if (cancelled) return;
      n = Math.min(n + NEXT_BATCH, ranked.length);
      setVisibleCount(n);
      if (n < ranked.length) {
        raf = requestAnimationFrame(pump);
      }
    };

    raf = requestAnimationFrame(pump);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [ranked]);

  const visible = useMemo(
    () => ranked.slice(0, visibleCount),
    [ranked, visibleCount]
  );

  const emptyDb = pool !== null && pool.length === 0 && ward === "all" && !error;
  const showInitialSpinner = loadingPool && pool === null;
  const showingSearch = Boolean(query);
  const stillLoadingMore = visibleCount < ranked.length;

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
      ) : ranked.length === 0 && showingSearch ? (
        <EmptyState
          icon={Search}
          title="No matching voters"
          description="Try a shorter name piece (allu, ram, navi) or voter ID."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              {showingSearch
                ? `Showing ${visible.length} of ${ranked.length} for “${query}”`
                : `Showing ${visible.length} of ${ranked.length} voters`}
            </span>
            {loadingPool ? (
              <span className="text-xs text-muted-foreground/70">updating…</span>
            ) : stillLoadingMore ? (
              <span className="text-xs text-muted-foreground/70">loading more…</span>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {visible.map((voter) => (
              <VoterCard key={voter.id} voter={voter} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
