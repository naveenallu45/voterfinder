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
    else if (token.startsWith(q)) best = Math.max(best, 88);
    else if (q.startsWith(token) && token.length >= 4) best = Math.max(best, 82);
    else if (token.includes(q) && q.length >= 3) best = Math.max(best, 70);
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

export type RankableVoter = {
  englishName?: string | null;
  name?: string | null;
  englishRelativeName?: string | null;
  relativeName?: string | null;
  voterId?: string | null;
};

function wordScoreOnField(field: string, word: string): number {
  const lower = field.toLowerCase();
  const tokens = lower
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  if (tokens.includes(word)) return 100;
  // Prefer earlier name tokens (given name before surname)
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.startsWith(word) && word.length >= 2) {
      return Math.max(90 - i * 2, 80);
    }
    if (word.length >= 3 && t.includes(word)) {
      return Math.max(85 - i * 2, 75);
    }
  }
  return bestSpellScore(field, word);
}

/**
 * High-resolution relevance for sorting (higher = more relevant).
 * Exact / full-name / first-token hits beat soft spell and relative-only hits.
 */
export function relevanceScore(voter: RankableVoter, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;

  const person = [voter.englishName, voter.name].filter(
    (f): f is string => Boolean(f && f.trim())
  );
  const other = [voter.englishRelativeName, voter.relativeName, voter.voterId].filter(
    (f): f is string => Boolean(f && f.trim())
  );

  const englishQ = q.replace(/[^a-z0-9\s]/gi, " ").replace(/\s+/g, " ").trim();
  const compact = q.replace(/\s+/g, "");
  const looksLikeEpic = /^[a-z]{2,5}\d{3,12}$/i.test(compact);

  // EPIC / voter ID — never soft-match names against ID strings
  if (looksLikeEpic || (/^\d{3,}$/.test(compact) && compact.length >= 4)) {
    if (!voter.voterId) return 0;
    const vid = voter.voterId.toLowerCase().replace(/\s+/g, "");
    if (vid === compact) return 990_000;
    if (vid.startsWith(compact) && compact.length >= 3) return 920_000;
    if (compact.length >= 4 && vid.includes(compact)) return 850_000;
    return 0;
  }

  const words = searchTokens(englishQ)
    .map((t) => t.replace(/[^a-z0-9]/gi, ""))
    .filter((t) => t.length >= 2);

  if (!words.length && !/[a-z0-9]/i.test(q)) {
    // Telugu / non-latin: substring boost
    let best = 0;
    for (const f of [...person, ...other]) {
      const fl = f.toLowerCase();
      if (fl === q) best = Math.max(best, 1_000_000);
      else if (fl.startsWith(q)) best = Math.max(best, 900_000);
      else if (fl.includes(q)) best = Math.max(best, 700_000);
    }
    return best;
  }

  if (!words.length) return 0;

  // Exact full English name
  for (const f of person) {
    const fl = f.toLowerCase().trim();
    if (fl === englishQ || fl === q) return 1_000_000;
    if (englishQ.includes(" ") && fl.includes(englishQ)) return 950_000;
  }

  if (voter.voterId) {
    const vid = voter.voterId.toLowerCase().replace(/\s+/g, "");
    if (vid === compact) return 990_000;
    if (vid.startsWith(compact) && compact.length >= 3) return 920_000;
  }

  // Alphabetic epic-prefix style queries (e.g. "AEX") — ID only, skip name soft-match noise
  if (/^[a-z]{2,5}$/i.test(compact) && voter.voterId) {
    const vid = voter.voterId.toLowerCase().replace(/\s+/g, "");
    if (vid.startsWith(compact.toLowerCase())) return 920_000;
  }

  const scoreWord = (w: string): { person: number; other: number; pos: number } => {
    let personBest = 0;
    let pos = 99;
    for (const f of person) {
      const s = wordScoreOnField(f, w);
      if (s > personBest) personBest = s;
      const tokens = f
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ""));
      const idx = tokens.findIndex(
        (t) => t === w || t.startsWith(w) || bestSpellScore(t, w) >= 78
      );
      if (idx >= 0) pos = Math.min(pos, idx);
    }
    let otherBest = 0;
    for (const f of other) {
      otherBest = Math.max(otherBest, wordScoreOnField(f, w));
    }
    return { person: personBest, other: otherBest, pos };
  };

  const parts = words.map(scoreWord);
  const MIN = 58;
  if (words.length > 1 && parts.some((p) => Math.max(p.person, p.other) < MIN)) {
    return 0;
  }

  const personScores = parts.map((p) => p.person);
  const combined = parts.map((p) => Math.max(p.person, p.other - 8));
  const maxCombined = Math.max(...combined, 0);
  if (maxCombined < MIN) return 0;

  const avg = combined.reduce((a, b) => a + b, 0) / combined.length;
  const allPersonExact = personScores.every((s) => s >= 100);
  const allStrong = combined.every((s) => s >= 88);
  const earliest = Math.min(...parts.map((p) => p.pos));
  const nameLen = (voter.englishName || voter.name || "").length;

  // Tiered score so exact/person beats soft/relative
  let tier = 0;
  if (allPersonExact) tier = 800_000;
  else if (allStrong && personScores.every((s) => s >= 88)) tier = 700_000;
  else if (personScores.some((s) => s >= 100)) tier = 600_000;
  else if (personScores.some((s) => s >= 88)) tier = 500_000;
  else if (combined.some((s) => s >= 78)) tier = 400_000;
  else tier = 300_000;

  const quality = Math.round(avg * 1000);
  const positionBonus = Math.max(0, 50 - earliest * 10) * 100;
  const brevityBonus = Math.max(0, 40 - Math.min(nameLen, 40));

  return tier + quality + positionBonus + brevityBonus;
}

/** Filter + sort voters so the most relevant matches appear first. */
export function rankVotersByQuery<T extends RankableVoter>(
  voters: T[],
  query: string,
  limit = 0
): T[] {
  const q = query.trim();
  if (!q) return voters;

  const ranked = voters
    .map((v) => ({ v, score: relevanceScore(v, q) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.v.englishName || a.v.name || "").localeCompare(
        b.v.englishName || b.v.name || ""
      );
    });

  const sliced = limit > 0 ? ranked.slice(0, limit) : ranked;
  return sliced.map((row) => row.v);
}

/** Precomputed fields for aggressive client-side search. */
export type SearchIndexEntry<T extends RankableVoter = RankableVoter> = {
  voter: T;
  en: string;
  enTokens: string[];
  enFolded: string[];
  enSkel: string[];
  rel: string;
  relTokens: string[];
  relFolded: string[];
  relSkel: string[];
  telugu: string;
  vid: string;
  nameLen: number;
};

function tokenizeLatin(s: string): string[] {
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
}

/** Build once when the voter pool loads — search then scores without re-parsing. */
export function buildSearchIndex<T extends RankableVoter>(
  voters: T[]
): SearchIndexEntry<T>[] {
  return voters.map((voter) => {
    const en = (voter.englishName || "").toLowerCase().trim();
    const rel = (voter.englishRelativeName || "").toLowerCase().trim();
    const enTokens = tokenizeLatin(en);
    const relTokens = tokenizeLatin(rel);
    return {
      voter,
      en,
      enTokens,
      enFolded: enTokens.map((t) => phoneticFold(t).replace(/\s+/g, "")),
      enSkel: enTokens.map((t) => consonantSkeleton(t)),
      rel,
      relTokens,
      relFolded: relTokens.map((t) => phoneticFold(t).replace(/\s+/g, "")),
      relSkel: relTokens.map((t) => consonantSkeleton(t)),
      telugu: `${voter.name || ""} ${voter.relativeName || ""}`.toLowerCase(),
      vid: (voter.voterId || "").toLowerCase().replace(/\s+/g, ""),
      nameLen: (voter.englishName || voter.name || "").length,
    };
  });
}

function scoreTokenLists(
  tokens: string[],
  folded: string[],
  skels: string[],
  word: string,
  foldedQ: string,
  skelQ: string
): { score: number; pos: number } {
  let best = 0;
  let pos = 99;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    let s = 0;
    if (t === word) s = 100;
    else if (t.startsWith(word) && word.length >= 2) s = Math.max(90 - i * 2, 80);
    else if (word.length >= 3 && t.includes(word)) s = Math.max(85 - i * 2, 75);
    else {
      const f = folded[i] || "";
      const sk = skels[i] || "";
      if (f && f === foldedQ) s = 92;
      else if (f && (f.startsWith(foldedQ) || (foldedQ.startsWith(f) && f.length >= 4)))
        s = 80;
      else if (skelQ.length >= 2 && sk.length >= 2 && sk === skelQ) s = 78;
      else if (
        skelQ.length >= 2 &&
        sk.length >= 2 &&
        Math.min(sk.length, skelQ.length) >= 2 &&
        (sk.startsWith(skelQ) || skelQ.startsWith(sk))
      ) {
        s = 62;
      } else if (f && foldedQ) {
        const dist = editDistance(f, foldedQ);
        const max = maxSpellDistance(Math.min(f.length, foldedQ.length));
        if (dist <= max) s = Math.round(72 - dist * 12);
        else if (skelQ.length >= 3 && sk.length >= 3 && editDistance(sk, skelQ) <= 1) {
          s = 55;
        }
      }
    }
    if (s > best) {
      best = s;
      pos = i;
    } else if (s >= 78 && i < pos) {
      pos = i;
    }
  }
  return { score: best, pos };
}

/**
 * Fast ranked search over a prebuilt index.
 * Returns most-relevant first; `limit` caps DOM work (default 80).
 */
export function rankIndexedVoters<T extends RankableVoter>(
  index: SearchIndexEntry<T>[],
  query: string,
  /** Cap results; 0 / omit = all relevant matches (caller can progressive-render). */
  limit = 0
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return index.map((e) => e.voter);

  const take = (rows: T[]) => (limit > 0 ? rows.slice(0, limit) : rows);

  const compact = q.replace(/\s+/g, "");
  const looksLikeEpic = /^[a-z]{2,5}\d{3,12}$/i.test(compact);
  const englishQ = q.replace(/[^a-z0-9\s]/gi, " ").replace(/\s+/g, " ").trim();

  if (looksLikeEpic || (/^\d{3,}$/.test(compact) && compact.length >= 4)) {
    const hits: Array<{ v: T; score: number }> = [];
    for (const e of index) {
      if (!e.vid) continue;
      let score = 0;
      if (e.vid === compact) score = 990_000;
      else if (e.vid.startsWith(compact) && compact.length >= 3) score = 920_000;
      else if (compact.length >= 4 && e.vid.includes(compact)) score = 850_000;
      if (score > 0) hits.push({ v: e.voter, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return take(hits.map((h) => h.v));
  }

  // Telugu / script query
  if (!/[a-z0-9]/i.test(q)) {
    const hits: Array<{ v: T; score: number }> = [];
    for (const e of index) {
      let score = 0;
      if (e.telugu === q || e.en === q) score = 1_000_000;
      else if (e.telugu.startsWith(q) || e.en.startsWith(q)) score = 900_000;
      else if (e.telugu.includes(q) || e.en.includes(q)) score = 700_000;
      if (score > 0) hits.push({ v: e.voter, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return take(hits.map((h) => h.v));
  }

  const words = searchTokens(englishQ)
    .map((t) => t.replace(/[^a-z0-9]/gi, ""))
    .filter((t) => t.length >= 2);
  if (!words.length) return [];

  const foldedWords = words.map((w) => phoneticFold(w).replace(/\s+/g, ""));
  const skelWords = words.map((w) => consonantSkeleton(w));
  const MIN = 62; // aggressive: only strong soft matches
  const hits: Array<{ v: T; score: number }> = [];

  for (const e of index) {
    // Exact full name
    if (e.en === englishQ || e.en === q) {
      hits.push({ v: e.voter, score: 1_000_000 });
      continue;
    }
    if (englishQ.includes(" ") && e.en.includes(englishQ)) {
      hits.push({ v: e.voter, score: 950_000 });
      continue;
    }
    if (e.vid) {
      if (e.vid === compact) {
        hits.push({ v: e.voter, score: 990_000 });
        continue;
      }
      if (e.vid.startsWith(compact) && compact.length >= 3) {
        hits.push({ v: e.voter, score: 920_000 });
        continue;
      }
    }

    const personParts: Array<{ score: number; pos: number }> = [];
    const otherParts: number[] = [];
    let weak = false;

    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi]!;
      const person = scoreTokenLists(
        e.enTokens,
        e.enFolded,
        e.enSkel,
        w,
        foldedWords[wi]!,
        skelWords[wi]!
      );
      // Telugu substring as light person boost
      if (person.score < 70 && e.telugu.includes(w) && w.length >= 3) {
        person.score = Math.max(person.score, 70);
      }
      const rel = scoreTokenLists(
        e.relTokens,
        e.relFolded,
        e.relSkel,
        w,
        foldedWords[wi]!,
        skelWords[wi]!
      );
      personParts.push(person);
      otherParts.push(rel.score);
      if (words.length > 1 && Math.max(person.score, rel.score) < MIN) {
        weak = true;
        break;
      }
    }
    if (weak) continue;

    const personScores = personParts.map((p) => p.score);
    const combined = personParts.map((p, i) =>
      Math.max(p.score, (otherParts[i] || 0) - 8)
    );
    const maxCombined = Math.max(...combined, 0);
    if (maxCombined < MIN) continue;

    const avg = combined.reduce((a, b) => a + b, 0) / combined.length;
    const allPersonExact = personScores.every((s) => s >= 100);
    const allStrong = combined.every((s) => s >= 88);
    const earliest = Math.min(...personParts.map((p) => p.pos));

    let tier = 0;
    if (allPersonExact) tier = 800_000;
    else if (allStrong && personScores.every((s) => s >= 88)) tier = 700_000;
    else if (personScores.some((s) => s >= 100)) tier = 600_000;
    else if (personScores.some((s) => s >= 88)) tier = 500_000;
    else if (combined.some((s) => s >= 78)) tier = 400_000;
    else tier = 300_000;

    const score =
      tier +
      Math.round(avg * 1000) +
      Math.max(0, 50 - earliest * 10) * 100 +
      Math.max(0, 40 - Math.min(e.nameLen, 40));

    hits.push({ v: e.voter, score });
  }

  hits.sort((a, b) => b.score - a.score);
  return take(hits.map((h) => h.v));
}
