import type { VoterCardData } from "@/components/voters/voter-card";

const DB_NAME = "voterfinder_cache";
const DB_VERSION = 1;
const STORE = "lists";
const FLAG_PREFIX = "vf_list_ready_v2:";
const WARDS_KEY = "vf_wards_v2";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type ListRecord = {
  ward: string;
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

function canUseWindow(): boolean {
  return typeof window !== "undefined";
}

export function votersCacheKey(ward: string): string {
  return ward || "all";
}

function readyFlagKey(ward: string): string {
  return `${FLAG_PREFIX}${votersCacheKey(ward)}`;
}

/** Sync check — used to skip the boot splash on refresh. */
export function hasVotersCacheSync(ward: string): boolean {
  if (!canUseWindow()) return false;
  try {
    return localStorage.getItem(readyFlagKey(ward)) === "1";
  } catch {
    return false;
  }
}

function markVotersCacheReady(ward: string, ready: boolean): void {
  if (!canUseWindow()) return;
  try {
    if (ready) localStorage.setItem(readyFlagKey(ward), "1");
    else localStorage.removeItem(readyFlagKey(ward));
  } catch {
    // ignore
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "ward" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

/** Read full list from IndexedDB (survives refresh; large lists OK). */
export async function readVotersCache(ward: string): Promise<VoterCardData[] | null> {
  if (!canUseWindow() || !window.indexedDB) return null;
  try {
    const db = await openDb();
    const row = await new Promise<ListRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(votersCacheKey(ward));
      req.onsuccess = () => resolve(req.result as ListRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!row?.items || !Array.isArray(row.items)) {
      markVotersCacheReady(ward, false);
      return null;
    }
    if (Date.now() - (row.savedAt || 0) > MAX_AGE_MS) {
      markVotersCacheReady(ward, false);
      return null;
    }
    markVotersCacheReady(ward, true);
    return row.items;
  } catch {
    return null;
  }
}

export async function writeVotersCache(
  ward: string,
  items: VoterCardData[]
): Promise<void> {
  if (!canUseWindow() || !window.indexedDB) return;
  try {
    const db = await openDb();
    const record: ListRecord = {
      ward: votersCacheKey(ward),
      savedAt: Date.now(),
      items,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    markVotersCacheReady(ward, true);
  } catch {
    markVotersCacheReady(ward, false);
  }
}

export function readWardsCache(): WardsCache["wards"] | null {
  if (!canUseWindow()) return null;
  try {
    const raw = localStorage.getItem(WARDS_KEY);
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
  if (!canUseWindow()) return;
  try {
    const payload: WardsCache = { savedAt: Date.now(), wards };
    localStorage.setItem(WARDS_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}
