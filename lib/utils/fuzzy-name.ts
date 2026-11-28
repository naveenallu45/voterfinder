/**
 * Soft name matching for English / Romanized voter names.
 * Example: "navi" ≈ "navee" / "naveen" at a word start — not mid-name noise.
 */

const VOWEL = /[aeiouy]/i;

/** Collapse Indian-English vowel spellings toward a stable key. */
export function phoneticFold(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((token) =>
      token
        .replace(/ee|ie|ei|i+|y+/g, "i")
        .replace(/oo|ou|u+/g, "u")
        .replace(/aa|a+/g, "a")
        .replace(/e+/g, "e")
        .replace(/ph/g, "f")
        .replace(/kh/g, "k")
        .replace(/th/g, "t")
        .replace(/dh/g, "d")
        .replace(/bh/g, "b")
        .replace(/gh/g, "g")
        .replace(/sh|sch/g, "s")
        .replace(/(.)\1+/g, "$1")
    )
    .join(" ");
}

/**
 * Word-start vowel-flexible regex.
 * "navi" → [[:<:]]n[aeiouy]+v[aeiouy]+
 */
export function flexibleVowelRegex(query: string): string | null {
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (q.length < 2) return null;

  const parts: string[] = [];
  let i = 0;
  while (i < q.length) {
    if (VOWEL.test(q[i]!)) {
      parts.push("[aeiouy]+");
      while (i < q.length && VOWEL.test(q[i]!)) i += 1;
    } else {
      const ch = q[i]!;
      parts.push(ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      i += 1;
    }
  }
  // Allow extra trailing vowels: navi → naveen
  parts.push("[aeiouy]*");
  return `[[:<:]]${parts.join("")}`;
}

/** Prefix / exact spelling variants for a single token. */
export function spellingVariants(query: string): string[] {
  const base = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (base.length < 2) return [];
  const out = new Set<string>([base]);
  const fold = phoneticFold(base).replace(/\s+/g, "");
  if (fold) out.add(fold);

  out.add(base.replace(/i/g, "ee"));
  out.add(base.replace(/ee/g, "i"));
  out.add(base.replace(/y/g, "i"));
  out.add(base.replace(/i/g, "y"));
  // navi → naveen
  if (base.endsWith("i") || base.endsWith("ee") || base.endsWith("y")) {
    const stem = base.replace(/(ee|i|y)$/i, "");
    out.add(`${stem}een`);
    out.add(`${stem}in`);
    out.add(`${stem}en`);
  }

  return [...out].filter((v) => v.length >= 2).slice(0, 16);
}

/** True if any name token starts with query or a phonetic/spelling variant. */
export function tokenMatchesQuery(englishName: string | null | undefined, query: string): boolean {
  if (!englishName || !query) return false;
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (q.length < 2) return false;
  const foldedQ = phoneticFold(q).replace(/\s+/g, "");
  const variants = new Set(spellingVariants(q));

  for (const raw of englishName.toLowerCase().split(/\s+/)) {
    const token = raw.replace(/[^a-z0-9]/g, "");
    if (!token) continue;
    if (token.startsWith(q) || (q.startsWith(token) && token.length >= 3)) return true;
    for (const v of variants) {
      if (token.startsWith(v) || (v.startsWith(token) && token.length >= Math.min(4, v.length))) {
        return true;
      }
    }
    const foldedToken = phoneticFold(token).replace(/\s+/g, "");
    if (
      foldedToken.startsWith(foldedQ) ||
      (foldedQ.startsWith(foldedToken) && foldedToken.length >= 3)
    ) {
      return true;
    }
  }
  return false;
}
