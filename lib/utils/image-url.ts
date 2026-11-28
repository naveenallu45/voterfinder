export function voterImageUrl(
  storageKey: string | null | undefined,
  cacheKey?: string | null
): string | null {
  if (!storageKey) return null;
  const path = `/api/images/${storageKey.split("/").map(encodeURIComponent).join("/")}`;
  // Bust browser cache when the same storage key is reused after re-import
  if (cacheKey) {
    return `${path}?v=${encodeURIComponent(cacheKey)}`;
  }
  return path;
}
