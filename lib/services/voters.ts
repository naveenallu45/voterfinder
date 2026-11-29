import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import {
  consonantSkeletonRegex,
  countTokenHits,
  flexibleVowelRegex,
  phoneticFold,
  rankVotersByQuery,
  relevanceScore,
  searchTokens,
  spellClose,
  spellingVariants,
  tokenMatchesQuery,
} from "@/lib/utils/fuzzy-name";
import { normalizeName } from "@/lib/utils/normalize";
import { splitPersonAndRelative } from "@/lib/utils/split-person-name";
import { hasLatinLetters, toEnglishName } from "@/lib/utils/transliterate";

function withSplitNames<T extends {
  name: string | null;
  englishName: string | null;
  relativeName?: string | null;
  englishRelativeName?: string | null;
  relationType?: string | null;
}>(row: T): T {
  const split = splitPersonAndRelative(row);
  return {
    ...row,
    name: split.name,
    englishName: split.englishName,
    relativeName: split.relativeName,
    englishRelativeName: split.englishRelativeName,
    relationType: split.relationType,
  };
}

export type VoterListItem = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName: string | null;
  relativeName: string | null;
  englishRelativeName: string | null;
  relationType: string | null;
  wardNumber: string | null;
  partNumber: string | null;
  serialNumber: string | null;
  sourcePage: number | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  assemblyConstituency: string | null;
  imagePath: string | null;
  faceStatus: string;
};

const LIST_SELECT = {
  id: true,
  voterId: true,
  name: true,
  englishName: true,
  relativeName: true,
  englishRelativeName: true,
  relationType: true,
  wardNumber: true,
  partNumber: true,
  serialNumber: true,
  sourcePage: true,
  houseNumber: true,
  age: true,
  gender: true,
  assemblyConstituency: true,
  imagePath: true,
  faceStatus: true,
} as const;

type ListRow = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName: string | null;
  relativeName: string | null;
  englishRelativeName: string | null;
  relationType: string | null;
  wardNumber: string | null;
  partNumber: string | null;
  serialNumber: string | null;
  sourcePage: number | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  assemblyConstituency: string | null;
  imagePath: string | null;
  faceStatus: string;
};

function rankScore(
  voter: {
    englishName: string | null;
    englishRelativeName?: string | null;
    name: string | null;
    relativeName?: string | null;
    voterId: string | null;
  },
  query: string,
  englishQ: string,
  foldedQ: string,
  tokens: string[]
): number {
  const en = (voter.englishName || "").toLowerCase();
  const enRel = (voter.englishRelativeName || "").toLowerCase();
  const name = (voter.name || "").toLowerCase();
  const rel = (voter.relativeName || "").toLowerCase();
  const vid = (voter.voterId || "").toLowerCase();
  const q = query.toLowerCase();
  let score = 0;

  const nameTokens = en.split(/\s+/).filter(Boolean);
  for (const token of nameTokens) {
    if (token === englishQ || token === q) score += 100;
    else if (token.startsWith(englishQ) || token.startsWith(q)) score += 55;
    else if (token.includes(englishQ) || token.includes(q)) score += 28;
    else if (phoneticFold(token).replace(/\s+/g, "") === foldedQ) score += 45;
    else if (phoneticFold(token).replace(/\s+/g, "").startsWith(foldedQ)) score += 32;
    else if (spellClose(token, englishQ) || spellClose(token, q)) score += 36;
  }

  // Multi-word: reward each soft-matching token
  if (tokens.length) {
    const hits = countTokenHits(
      [voter.englishName, voter.englishRelativeName, voter.name, voter.relativeName, voter.voterId],
      tokens
    );
    score += hits * 40;
    if (hits === tokens.length) score += 60;
  }

  if (vid && (vid === q || vid.includes(q.replace(/\s+/g, "")))) score += 50;
  if (name.includes(q) || rel.includes(q)) score += 18;
  if (enRel && tokenMatchesQuery(enRel, englishQ)) score += 20;
  if (tokenMatchesQuery(en, englishQ)) score += 12;
  return score;
}

/**
 * Broad candidate SQL: OR across tokens / spelling variants / vowel-flex regex.
 */
async function searchVotersSql(params: {
  query: string;
  englishQ: string;
  tokens: string[];
  ward: string;
  limit?: number;
  isLatin: boolean;
}): Promise<ListRow[]> {
  const { query, englishQ, tokens, ward, limit, isLatin } = params;
  const wardFilter = ward && ward !== "all";
  const fetchLimit = limit ?? 20000;

  const conditions: string[] = [];
  const values: unknown[] = [];
  let p = 1;

  const add = (fragment: string, value: unknown) => {
    conditions.push(fragment.replace(/\$X/g, `$${p}`));
    values.push(value);
    p += 1;
  };

  const compact = query.replace(/\s+/g, "");
  add(`"voterId" ILIKE $X`, `%${compact}%`);
  add(`"voterId" ILIKE $X`, `${compact}%`);
  add(`"houseNumber" ILIKE $X`, `%${query}%`);
  add(`name ILIKE $X`, `%${query}%`);
  add(`"relativeName" ILIKE $X`, `%${query}%`);
  add(`"englishName" ILIKE $X`, `%${englishQ}%`);
  add(`"englishRelativeName" ILIKE $X`, `%${englishQ}%`);

  const tokenList = tokens.length ? tokens : [englishQ || query].filter(Boolean);
  for (const raw of tokenList) {
    const token = raw.toLowerCase();
    const latin = token.replace(/[^a-z0-9]/g, "");
    add(`name ILIKE $X`, `%${token}%`);
    add(`"relativeName" ILIKE $X`, `%${token}%`);
    if (latin.length >= 2) {
      add(`"englishName" ILIKE $X`, `%${latin}%`);
      add(`"englishRelativeName" ILIKE $X`, `%${latin}%`);
      add(`"voterId" ILIKE $X`, `%${latin}%`);
      if (isLatin) {
        for (const v of spellingVariants(latin).slice(0, 18)) {
          add(`"englishName" ILIKE $X`, `%${v}%`);
          add(`"englishRelativeName" ILIKE $X`, `%${v}%`);
        }
        const flex = flexibleVowelRegex(latin);
        if (flex) {
          add(`"englishName" ~* $X`, flex);
          add(`"englishRelativeName" ~* $X`, flex);
        }
        const skeleton = consonantSkeletonRegex(latin);
        if (skeleton) {
          add(`"englishName" ~* $X`, skeleton);
          add(`"englishRelativeName" ~* $X`, skeleton);
        }
      }
    }
  }

  const whereParts = [`(${conditions.join(" OR ")})`];
  if (wardFilter) {
    whereParts.push(`"wardNumber" = $${p}`);
    values.push(ward);
    p += 1;
  }

  values.push(fetchLimit);
  const limitParam = `$${p}`;

  const sql = `
    SELECT
      id,
      "voterId",
      name,
      "englishName",
      "relativeName",
      "englishRelativeName",
      "relationType",
      "wardNumber",
      "partNumber",
      "serialNumber",
      "sourcePage",
      "houseNumber",
      age,
      gender,
      "assemblyConstituency",
      "imagePath",
      "faceStatus"::text AS "faceStatus"
    FROM voters
    WHERE ${whereParts.join(" AND ")}
    LIMIT ${limitParam}
  `;

  return prisma.$queryRawUnsafe<ListRow[]>(sql, ...values);
}

export async function searchVoters(params: {
  q: string;
  ward: string;
  limit?: number;
}) {
  const { q, ward } = params;
  // No pagination by default — return the full list / all matches.
  const limit = params.limit;
  const where: Prisma.VoterWhereInput = {};

  if (ward && ward !== "all") {
    where.wardNumber = ward;
  }

  const query = q.trim();
  if (!query) {
    const items = await prisma.voter.findMany({
      where,
      orderBy: [{ wardNumber: "asc" }, { serialNumber: "asc" }, { name: "asc" }],
      ...(limit ? { take: limit } : {}),
      select: LIST_SELECT,
    });
    const mapped = items.map(withSplitNames);
    return { items: mapped, total: mapped.length };
  }

  const normalized = normalizeName(query) ?? query.toLowerCase();
  const englishQ = (toEnglishName(query) ?? normalized).toLowerCase();
  const foldedQ = phoneticFold(englishQ).replace(/\s+/g, "");
  const isLatin = hasLatinLetters(query);
  const looksLikeEpic = /^[A-Z]{2,5}\d{4,10}$/i.test(query.replace(/\s+/g, ""));
  const tokens = searchTokens(isLatin ? englishQ : query);

  // Latin / soft-spell: rank full ward pool — most relevant first.
  if (isLatin && !looksLikeEpic && englishQ.replace(/[^a-z0-9]/g, "").length >= 2) {
    const pool = await prisma.voter.findMany({
      where,
      select: LIST_SELECT,
    });
    let ranked = rankVotersByQuery(pool.map(withSplitNames), query);
    if (limit) ranked = ranked.slice(0, limit);
    return { items: ranked, total: ranked.length };
  }

  let items: ListRow[] = [];
  try {
    items = await searchVotersSql({
      query,
      englishQ,
      tokens,
      ward,
      limit,
      isLatin,
    });
  } catch {
    const or: Prisma.VoterWhereInput[] = [
      { name: { contains: query, mode: "insensitive" } },
      { relativeName: { contains: query, mode: "insensitive" } },
      { normalizedName: { contains: normalized, mode: "insensitive" } },
      { voterId: { contains: query.replace(/\s+/g, ""), mode: "insensitive" } },
      { houseNumber: { contains: query, mode: "insensitive" } },
      { englishName: { contains: englishQ, mode: "insensitive" } },
      { englishRelativeName: { contains: englishQ, mode: "insensitive" } },
    ];
    for (const t of tokens) {
      or.push({ englishName: { contains: t, mode: "insensitive" } });
      or.push({ englishRelativeName: { contains: t, mode: "insensitive" } });
      or.push({ name: { contains: t, mode: "insensitive" } });
    }
    items = await prisma.voter.findMany({
      where: {
        ...(ward && ward !== "all" ? { wardNumber: ward } : {}),
        OR: or,
      },
      ...(limit ? { take: limit } : {}),
      select: LIST_SELECT,
    });
  }

  if (!looksLikeEpic && tokens.length > 0) {
    items = items.filter((v) => {
      const hits = countTokenHits(
        [v.englishName, v.englishRelativeName, v.name, v.relativeName, v.voterId, v.houseNumber],
        tokens
      );
      return hits >= 1;
    });
  }

  const mapped = items.map(withSplitNames);
  mapped.sort((a, b) => {
    const byRel = relevanceScore(b, query) - relevanceScore(a, query);
    if (byRel !== 0) return byRel;
    const byLegacy =
      rankScore(b, query, englishQ, foldedQ, tokens) -
      rankScore(a, query, englishQ, foldedQ, tokens);
    if (byLegacy !== 0) return byLegacy;
    return (a.englishName || a.name || "").localeCompare(b.englishName || b.name || "");
  });

  const out = limit ? mapped.slice(0, limit) : mapped;
  return {
    items: out,
    total: out.length,
  };
}

export async function getVoterById(id: string) {
  const voter = await prisma.voter.findUnique({ where: { id } });
  if (!voter) return null;
  return withSplitNames(voter);
}

export async function listWards() {
  return prisma.ward.findMany({
    orderBy: { wardNumber: "asc" },
    select: {
      id: true,
      wardNumber: true,
      wardName: true,
      _count: { select: { voters: true } },
    },
  });
}

export async function getStats() {
  const [voterCount, wardCount, photoCount, embeddingCount] = await Promise.all([
    prisma.voter.count(),
    prisma.ward.count(),
    prisma.voter.count({ where: { imagePath: { not: null } } }),
    prisma
      .$queryRawUnsafe<Array<{ count: bigint }>>(
        `SELECT COUNT(*)::bigint AS count FROM voters WHERE face_embedding IS NOT NULL`
      )
      .then((rows) => Number(rows[0]?.count ?? 0))
      .catch(() => 0),
  ]);
  return { voterCount, wardCount, photoCount, embeddingCount };
}
