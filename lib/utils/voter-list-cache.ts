import type { VoterCardData } from "@/components/voters/voter-card";

const PREFIX = "vf_voters_v1:";
const WARDS_KEY = "vf_wards_v1";
/** Keep cache for a day — refresh still shows instantly, then soft-updates. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

type VotersCache = {
  savedAt: number;
  items: VoterCardData[];
};

type WardsCache = {
  savedAt: number;
  wards: Array<{
    id: string;
    wardNumber: string;
    wardName: string | null;
    _count: { voters: number };
  }>;
};

function canUseStorage(): boolean {
  return typeof window !== "undefined" && typeof sessionStorage !== "undefined";
}

export function votersCacheKey(ward: string): string {
  return `${PREFIX}${ward || "all"}`;
}

export function readVotersCache(ward: string): VoterCardData[] | null {
  if (!canUseStorage()) return null;
  try {
    const raw = sessionStorage.getItem(votersCacheKey(ward));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VotersCache;
    if (!parsed?.items || !Array.isArray(parsed.items)) return null;
    if (Date.now() - (parsed.savedAt || 0) > MAX_AGE_MS) return null;
    return parsed.items;
  } catch {
    return null;
  }
}

export function writeVotersCache(ward: string, items: VoterCardData[]): void {
  if (!canUseStorage()) return;
  try {
    const payload: VotersCache = { savedAt: Date.now(), items };
    sessionStorage.setItem(votersCacheKey(ward), JSON.stringify(payload));
  } catch {
    // Quota / private mode — ignore
  }
}

export function readWardsCache(): WardsCache["wards"] | null {
  if (!canUseStorage()) return null;
  try {
    const raw = sessionStorage.getItem(WARDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WardsCache;
    if (!parsed?.wards || !Array.isArray(parsed.wards)) return null;
    if (Date.now() - (parsed.savedAt || 0) > MAX_AGE_MS) return null;
    return parsed.wards;
  } catch {
    return null;
  }
}

export function writeWardsCache(wards: WardsCache["wards"]): void {
  if (!canUseStorage()) return;
  try {
    const payload: WardsCache = { savedAt: Date.now(), wards };
    sessionStorage.setItem(WARDS_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}
