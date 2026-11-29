/**
 * Soft name matching for English / Romanized voter names.
 * Examples:
 *   "navi"  ≈ "naveen"
 *   "siva"  ≈ "shiva"
 *   "ramana" ≈ "ramanna" (near-spell)
 */

const VOWEL = /[aeiouy]/i;

/** Collapse Indian-English spellings toward a stable phonetic key. */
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
        .replace(/sch|sh/g, "s")
        .replace(/x/g, "ks")
        .replace(/w/g, "v")
        .replace(/z/g, "j")
        .replace(/c(?!h)/g, "k")
        .replace(/(.)\1+/g, "$1")
    )
    .join(" ");
}

/** Levenshtein distance (small strings only). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const prev = new Array<number>(cols);
  const cur = new Array<number>(cols);
  for (let j = 0; j < cols; j++) prev[j] = j;
  for (let i = 1; i < rows; i++) {
    cur[0] = i;
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j < cols; j++) prev[j] = cur[j]!;
  }
  return prev[b.length]!;
}

/** Allowed edit distance for near-spell matches (generous). */
export function maxSpellDistance(len: number): number {
  if (len <= 3) return 1;
  if (len <= 5) return 2;
  if (len <= 8) return 3;
  if (len <= 12) return 3;
  return 4;
}

/** Consonant skeleton only (siva/shiva → sv). */
export function consonantSkeleton(input: string): string {
  return phoneticFold(input)
    .replace(/\s+/g, "")
    .replace(/[aeiouy]/g, "");
}

/** True when two folded spellings are close enough. */
export function spellClose(a: string, b: string): boolean {
  const fa = phoneticFold(a).replace(/\s+/g, "");
  const fb = phoneticFold(b).replace(/\s+/g, "");
  if (!fa || !fb) return false;
  if (fa === fb) return true;
  const minLen = Math.min(fa.length, fb.length);
  if (minLen >= 3 && (fa.startsWith(fb) || fb.startsWith(fa))) {
    return Math.abs(fa.length - fb.length) <= maxSpellDistance(minLen + 1);
  }
  // Same consonants in order (siva ↔ shiva ↔ seeva)
  const ca = consonantSkeleton(a);
  const cb = consonantSkeleton(b);
  if (ca.length >= 2 && cb.length >= 2 && ca === cb) return true;
  if (ca.length >= 3 && cb.length >= 3) {
    if (ca.startsWith(cb) || cb.startsWith(ca)) return true;
    if (editDistance(ca, cb) <= 1) return true;
  }
  if (minLen < 3) return false;
  const dist = editDistance(fa, fb);
  return dist <= maxSpellDistance(minLen);
}

/**
 * Best soft-match score of query against one name field (0–100).
 * Higher = closer spelling / sound — not exact match required.
 */
export function bestSpellScore(field: string | null | undefined, query: string): number {
  if (!field || !query) return 0;
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (q.length < 2) return 0;
  const foldedQ = phoneticFold(q).replace(/\s+/g, "");
  const skelQ = consonantSkeleton(q);
  let best = 0;

  for (const raw of field.toLowerCase().split(/\s+/)) {
    const token = raw.replace(/[^a-z0-9]/g, "");
    if (!token) continue;
    const folded = phoneticFold(token).replace(/\s+/g, "");
    const skel = consonantSkeleton(token);

    if (token === q) best = Math.max(best, 100);
    else if (token.startsWith(q) || q.startsWith(token)) best = Math.max(best, 88);
    else if (token.includes(q)) best = Math.max(best, 70);
    else if (folded === foldedQ) best = Math.max(best, 92);
    else if (folded.startsWith(foldedQ) || foldedQ.startsWith(folded)) best = Math.max(best, 80);
    else if (skelQ.length >= 2 && skel.length >= 2 && skel === skelQ) {
      best = Math.max(best, 78);
    } else if (
      skelQ.length >= 2 &&
      skel.length >= 2 &&
      (skel.startsWith(skelQ) || skelQ.startsWith(skel)) &&
      Math.min(skel.length, skelQ.length) >= 2
    ) {
      best = Math.max(best, 62);
    } else {
      const dist = editDistance(folded, foldedQ);
      const max = maxSpellDistance(Math.min(folded.length, foldedQ.length));
      if (dist <= max) {
        best = Math.max(best, Math.round(72 - dist * 12));
      } else if (
        skelQ.length >= 3 &&
        skel.length >= 3 &&
        editDistance(skel, skelQ) <= 1
      ) {
        best = Math.max(best, 55);
      }
    }
  }
  return best;
}

/**
 * Word-start vowel-flexible regex with s/sh softness.
 * "siva" → [[:<:]]s[h]?[aeiouy]+v[aeiouy]+
 */
export function flexibleVowelRegex(query: string): string | null {
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (q.length < 2) return null;

  const parts: string[] = [];
  let i = 0;
  while (i < q.length) {
    if (q.startsWith("sh", i)) {
      parts.push("s[h]?");
      i += 2;
      continue;
    }
    if (q[i] === "s") {
      parts.push("s[h]?");
      i += 1;
      continue;
    }
    if (q[i] === "w" || q[i] === "v") {
      parts.push("[vw]");
      i += 1;
      continue;
    }
    if (VOWEL.test(q[i]!)) {
      parts.push("[aeiouy]+");
      while (i < q.length && VOWEL.test(q[i]!)) i += 1;
    } else {
      const ch = q[i]!;
      parts.push(ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      i += 1;
    }
  }
  parts.push("[aeiouy]*");
  return `[[:<:]]${parts.join("")}`;
}

/**
 * Consonant skeleton regex for broad SQL recall.
 * "siva" / "shiva" → [[:<:]]s[h]?[aeiouy]*v
 */
export function consonantSkeletonRegex(query: string): string | null {
  const fold = phoneticFold(query).replace(/[^a-z]/g, "");
  if (fold.length < 2) return null;
  const consonants = fold.replace(/[aeiouy]/g, "");
  if (consonants.length < 2) return null;
  const parts: string[] = [];
  for (let i = 0; i < Math.min(consonants.length, 4); i++) {
    const ch = consonants[i]!;
    if (ch === "s") parts.push("s[h]?");
    else if (ch === "v") parts.push("[vw]");
    else parts.push(ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (i < Math.min(consonants.length, 4) - 1) parts.push("[aeiouy]*");
  }
  return `[[:<:]]${parts.join("")}`;
}

/** Common Indian-English consonant swaps for one token. */
function consonantVariants(base: string): string[] {
  const out = new Set<string>([base]);

  if (base.startsWith("sh")) out.add(`s${base.slice(2)}`);
  if (base.startsWith("s") && !base.startsWith("sh")) out.add(`sh${base.slice(1)}`);
  out.add(base.replace(/sh/g, "s"));
  if (!base.includes("sh") && /s/.test(base)) {
    out.add(base.replace(/s/g, "sh"));
  }

  if (base.includes("v")) out.add(base.replace(/v/g, "w"));
  if (base.includes("w")) out.add(base.replace(/w/g, "v"));

  if (base.includes("c") && !base.includes("ch")) out.add(base.replace(/c/g, "k"));
  if (base.includes("k")) out.add(base.replace(/k/g, "c"));

  return [...out];
}

/** Single-edit typo variants (delete / adjacent swap). */
function typoVariants(base: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i < base.length; i++) {
    out.add(base.slice(0, i) + base.slice(i + 1));
  }
  for (let i = 0; i < base.length - 1; i++) {
    out.add(base.slice(0, i) + base[i + 1] + base[i] + base.slice(i + 2));
  }
  // double a letter (ramana → ramanna)
  for (let i = 0; i < base.length; i++) {
    out.add(base.slice(0, i) + base[i] + base.slice(i));
  }
  return [...out].filter((v) => v.length >= 2);
}

/** Prefix / exact spelling variants for a single token. */
export function spellingVariants(query: string): string[] {
  const base = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (base.length < 2) return [];
  const out = new Set<string>([base]);
  const fold = phoneticFold(base).replace(/\s+/g, "");
  if (fold) out.add(fold);

  for (const c of consonantVariants(base)) {
    out.add(c);
    const cf = phoneticFold(c).replace(/\s+/g, "");
    if (cf) out.add(cf);
  }

  out.add(base.replace(/i/g, "ee"));
  out.add(base.replace(/ee/g, "i"));
  out.add(base.replace(/y/g, "i"));
  out.add(base.replace(/i/g, "y"));
  out.add(base.replace(/a/g, "aa"));
  out.add(base.replace(/aa/g, "a"));
  out.add(base.replace(/u/g, "oo"));
  out.add(base.replace(/oo/g, "u"));

  if (base.endsWith("i") || base.endsWith("ee") || base.endsWith("y")) {
    const stem = base.replace(/(ee|i|y)$/i, "");
    out.add(`${stem}een`);
    out.add(`${stem}in`);
    out.add(`${stem}en`);
    for (const c of consonantVariants(stem)) {
      out.add(`${c}een`);
      out.add(`${c}in`);
    }
  }

  for (const t of typoVariants(base).slice(0, 16)) {
    out.add(t);
  }

  for (const c of [...out]) {
    out.add(c.replace(/i/g, "ee"));
    out.add(c.replace(/ee/g, "i"));
  }

  return [...out].filter((v) => v.length >= 2).slice(0, 40);
}

/** True if any name token soft-matches query (spell / phonetic / near-typo). */
export function tokenMatchesQuery(englishName: string | null | undefined, query: string): boolean {
  if (!englishName || !query) return false;
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (q.length < 2) return false;
  const foldedQ = phoneticFold(q).replace(/\s+/g, "");

  for (const raw of englishName.toLowerCase().split(/\s+/)) {
    const token = raw.replace(/[^a-z0-9]/g, "");
    if (!token) continue;
    const foldedToken = phoneticFold(token).replace(/\s+/g, "");

    // Exact spelling / prefix / contains
    if (
      token === q ||
      token.startsWith(q) ||
      (q.length >= 3 && token.includes(q)) ||
      (q.startsWith(token) && token.length >= 3)
    ) {
      return true;
    }

    if (spellClose(q, token)) return true;

    if (
      foldedToken === foldedQ ||
      (foldedQ.length >= 3 &&
        (foldedToken.startsWith(foldedQ) || foldedQ.startsWith(foldedToken)))
    ) {
      return true;
    }

    // Only stronger spelling variants (skip single-edit noise for match tests)
    for (const v of spellingVariants(q).slice(0, 12)) {
      if (v.length < 3) continue;
      if (token === v || token.startsWith(v) || (v.startsWith(token) && token.length >= 3)) {
        return true;
      }
      if (spellClose(v, token)) return true;
    }
  }
  return false;
}

/** Split a search box value into lowercase word tokens (min length 2). */
export function searchTokens(query: string): string[] {
  return query
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^a-z0-9\u0C00-\u0C7F\s]/gi, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 6);
}

/** How many query tokens soft-match against a voter's English / Telugu names. */
export function countTokenHits(
  fields: Array<string | null | undefined>,
  tokens: string[]
): number {
  if (!tokens.length) return 0;
  let hits = 0;
  for (const token of tokens) {
    const latin = token.replace(/[^a-z0-9]/gi, "");
    const matched = fields.some((field) => {
      if (!field) return false;
      if (field.toLowerCase().includes(token)) return true;
      if (latin.length >= 2 && tokenMatchesQuery(field, latin)) return true;
      return false;
    });
    if (matched) hits += 1;
  }
  return hits;
}
