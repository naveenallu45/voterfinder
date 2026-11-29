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
import {
  hasVotersCacheSync,
  readVotersCache,
  readWardsCache,
  writeVotersCache,
  writeWardsCache,
} from "@/lib/utils/voter-list-cache";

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
  const [wards, setWards] = useState<Ward[]>(() => readWardsCache() || []);
  const [error, setError] = useState<string | null>(null);
  /** Full list (all wards) — ward filter is client-side, no reload. */
  const [allPool, setAllPool] = useState<VoterCardData[] | null>(null);
  const [allIndex, setAllIndex] = useState<SearchIndexEntry<VoterCardData>[] | null>(
    null
  );
  const [loadingPool, setLoadingPool] = useState(
    () => !hasVotersCacheSync("all")
  );
  const [visibleCount, setVisibleCount] = useState(FIRST_BATCH);
  const showAllFromCache = useRef(false);

  useEffect(() => {
    fetch("/api/wards")
      .then((r) => r.json())
      .then((json) => {
        if (json.success) {
          const next = (json.data || []) as Ward[];
          setWards(next);
          writeWardsCache(next);
        }
      })
      .catch(() => undefined);
  }, []);

  // Load full list once — never refetch just to change ward.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      setError(null);
      const cachedItems = await readVotersCache("all");
      if (cancelled) return;

      if (cachedItems !== null) {
        setAllPool(cachedItems);
        setAllIndex(buildSearchIndex(cachedItems));
        setLoadingPool(false);
        showAllFromCache.current = true;
      } else {
        setLoadingPool(true);
      }

      try {
        const res = await fetch("/api/voters?q=&ward=");
        const json: SearchResponse = await res.json();
        if (cancelled) return;
        if (!json.success) {
          if (cachedItems === null) {
            setError(json.error || "Failed to load voters");
            setAllPool([]);
            setAllIndex([]);
          }
          return;
        }
        const items = json.data?.items || [];
        await writeVotersCache("all", items);
        if (cancelled) return;
        setAllPool(items);
        setAllIndex(buildSearchIndex(items));
      } catch {
        if (cancelled) return;
        if (cachedItems === null) {
          setError("Unable to reach the server");
          setAllPool([]);
          setAllIndex([]);
        }
      } finally {
        if (!cancelled) setLoadingPool(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const query = q.trim();

  const pool = useMemo(() => {
    if (!allPool) return null;
    if (ward === "all") return allPool;
    return allPool.filter((v) => v.wardNumber === ward);
  }, [allPool, ward]);

  const index = useMemo(() => {
    if (!pool) return null;
    // Reuse full index when all wards; otherwise build for ward slice.
    if (ward === "all") return allIndex;
    return buildSearchIndex(pool);
  }, [pool, ward, allIndex]);

  const ranked = useMemo(() => {
    if (!pool) return [];
    if (!query) return pool;
    if (!index) return [];
    return rankIndexedVoters(index, query, 0);
  }, [pool, index, query]);

  useLayoutEffect(() => {
    if (query) {
      setVisibleCount(ranked.length || FIRST_BATCH);
      return;
    }
    if (showAllFromCache.current) {
      setVisibleCount(ranked.length || FIRST_BATCH);
      showAllFromCache.current = false;
      return;
    }
    setVisibleCount(Math.min(FIRST_BATCH, ranked.length || FIRST_BATCH));
  }, [ranked, query, ward]);

  useEffect(() => {
    if (query) return;
    if (ranked.length <= FIRST_BATCH) return;

    let n = Math.min(FIRST_BATCH, ranked.length);
    let raf = 0;
    let cancelled = false;

    setVisibleCount((current) => {
      if (current >= ranked.length) {
        n = ranked.length;
        return current;
      }
      n = Math.min(FIRST_BATCH, ranked.length);
      return n;
    });

    const pump = () => {
      if (cancelled || n >= ranked.length) return;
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
  }, [ranked, query, ward]);

  const visible = useMemo(
    () => ranked.slice(0, visibleCount),
    [ranked, visibleCount]
  );

  const emptyDb =
    allPool !== null && allPool.length === 0 && ward === "all" && !error;
  const showInitialSpinner = loadingPool && allPool === null;
  const showingSearch = Boolean(query);
  const stillLoadingMore = visibleCount < ranked.length;

  function onSearchChange(value: string) {
    setQ(value);
    // Typing a search clears ward filter
    if (value.trim() && ward !== "all") {
      setWard("all");
    }
  }

  function onWardChange(value: string) {
    setWard(value);
    // Choosing a ward clears search
    if (q) setQ("");
  }

  return (
    <div className="space-y-6">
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
              onChange={(e) => onSearchChange(e.target.value)}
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
            onChange={(e) => onWardChange(e.target.value)}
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
      ) : ranked.length === 0 && ward !== "all" ? (
        <EmptyState
          icon={Search}
          title="No voters in this ward"
          description="Pick another ward or clear the filter."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              {showingSearch
                ? `Showing ${visible.length} of ${ranked.length} for “${query}”`
                : ward !== "all"
                  ? `Showing ${visible.length} of ${ranked.length} in ward ${ward}`
                  : `Showing ${visible.length} of ${ranked.length} voters`}
            </span>
            {stillLoadingMore ? (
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
