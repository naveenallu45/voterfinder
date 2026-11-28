export function normalizeName(name: string | null | undefined): string | null {
  if (!name) return null;
  return name
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function normalizeHouseNumber(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.replace(/\s+/g, "").trim().toUpperCase();
}

export function normalizeVoterId(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.replace(/\s+/g, "").trim().toUpperCase();
}

export function formatBytes(bytes: number | bigint): string {
  const n = typeof bytes === "bigint" ? Number(bytes) : bytes;
  if (!Number.isFinite(n) || n < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatSimilarity(score: number): string {
  return `${(score * 100).toFixed(1)}%`;
}
