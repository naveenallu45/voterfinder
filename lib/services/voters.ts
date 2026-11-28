import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import {
  flexibleVowelRegex,
  phoneticFold,
  spellingVariants,
  tokenMatchesQuery,
} from "@/lib/utils/fuzzy-name";
import { normalizeName } from "@/lib/utils/normalize";
import { hasLatinLetters, toEnglishName } from "@/lib/utils/transliterate";

export type VoterListItem = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName: string | null;
  wardNumber: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  imagePath: string | null;
  faceStatus: string;
};

const LIST_SELECT = {
  id: true,
  voterId: true,
  name: true,
  englishName: true,
  wardNumber: true,
  houseNumber: true,
  age: true,
  gender: true,
  imagePath: true,
  faceStatus: true,
} as const;

type ListRow = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName: string | null;
  wardNumber: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  imagePath: string | null;
  faceStatus: string;
};

function rankScore(
  voter: { englishName: string | null; name: string | null; voterId: string | null },
  query: string,
  englishQ: string,
  foldedQ: string
): number {
  const en = (voter.englishName || "").toLowerCase();
  const tokens = en.split(/\s+/).filter(Boolean);
  const name = (voter.name || "").toLowerCase();
  const vid = (voter.voterId || "").toLowerCase();
  const q = query.toLowerCase();
  let score = 0;

  for (const token of tokens) {
    if (token === englishQ || token === q) score += 100;
    else if (token.startsWith(englishQ) || token.startsWith(q)) score += 50;
    else if (phoneticFold(token).replace(/\s+/g, "") === foldedQ) score += 40;
    else if (phoneticFold(token).replace(/\s+/g, "").startsWith(foldedQ)) score += 30;
  }

  if (vid && (vid === q || vid.includes(q))) score += 35;
  if (name.includes(q)) score += 12;
  if (tokenMatchesQuery(en, englishQ)) score += 8;
  return score;
}

/**
 * Fast path: one SQL query, small candidate set, then rank in memory.
 * Avoids the old path that pulled up to 15k rows over Neon.
 */
async function searchVotersSql(params: {
  query: string;
  englishQ: string;
  ward: string;
  limit: number;
  flex: string | null;
  variants: string[];
  isLatin: boolean;
}): Promise<ListRow[]> {
  const { query, englishQ, ward, limit, flex, variants, isLatin } = params;
  const wardFilter = ward && ward !== "all";
  const fetchLimit = Math.min(Math.max(limit * 2, 40), 200);

  const conditions: string[] = [];
  const values: unknown[] = [];
  let p = 1;

  const add = (fragment: string, value: unknown) => {
    conditions.push(fragment.replace(/\$X/g, `$${p}`));
    values.push(value);
    p += 1;
  };

  add(`"voterId" ILIKE $X`, query);
  add(`"voterId" ILIKE $X`, `${query}%`);
  add(`"houseNumber" ILIKE $X`, query);
  add(`"houseNumber" ILIKE $X`, `${query}%`);
  add(`name ILIKE $X`, `%${query}%`);

  if (isLatin) {
    for (const v of variants.slice(0, 8)) {
      add(`"englishName" ILIKE $X`, `${v}%`);
      add(`"englishName" ILIKE $X`, `% ${v}%`);
    }
    if (englishQ.length >= 3) {
      add(`"englishRelativeName" ILIKE $X`, `${englishQ}%`);
      add(`"englishRelativeName" ILIKE $X`, `% ${englishQ}%`);
    }
  } else {
    add(`"englishName" ILIKE $X`, `%${englishQ}%`);
    add(`"relativeName" ILIKE $X`, `%${query}%`);
  }

  if (flex) {
    add(`"englishName" ~* $X`, flex);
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
      "wardNumber",
      "houseNumber",
      age,
      gender,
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
  // Short ranked page — UI never needs thousands of rows
  const limit = Math.min(params.limit ?? 80, 200);
  const where: Prisma.VoterWhereInput = {};

  if (ward && ward !== "all") {
    where.wardNumber = ward;
  }

  const query = q.trim();
  if (!query) {
    const [total, items] = await Promise.all([
      prisma.voter.count({ where }),
      prisma.voter.findMany({
        where,
        orderBy: [{ wardNumber: "asc" }, { serialNumber: "asc" }, { name: "asc" }],
        take: limit,
        select: LIST_SELECT,
      }),
    ]);
    return { items, total };
  }

  const normalized = normalizeName(query) ?? query.toLowerCase();
  const englishQ = (toEnglishName(query) ?? normalized).toLowerCase();
  const foldedQ = phoneticFold(englishQ).replace(/\s+/g, "");
  const variants = spellingVariants(englishQ);
  const isLatin = hasLatinLetters(query);
  const looksLikeEpic = /^[A-Z]{2,5}\d{4,10}$/i.test(query.replace(/\s+/g, ""));
  const flex =
    isLatin && englishQ.length >= 3 && !looksLikeEpic
      ? flexibleVowelRegex(englishQ)
      : null;

  let items: ListRow[] = [];
  try {
    items = await searchVotersSql({
      query,
      englishQ,
      ward,
      limit,
      flex,
      variants,
      isLatin,
    });
  } catch {
    const or: Prisma.VoterWhereInput[] = [
      { name: { contains: query, mode: "insensitive" } },
      { normalizedName: { contains: normalized, mode: "insensitive" } },
      { voterId: { contains: query, mode: "insensitive" } },
      { houseNumber: { contains: query, mode: "insensitive" } },
      { englishName: { contains: englishQ, mode: "insensitive" } },
    ];
    items = await prisma.voter.findMany({
      where: {
        ...(ward && ward !== "all" ? { wardNumber: ward } : {}),
        OR: or,
      },
      take: Math.min(limit * 2, 200),
      select: LIST_SELECT,
    });
  }

  if (isLatin && englishQ.length >= 2 && !looksLikeEpic) {
    items = items.filter(
      (v) =>
        tokenMatchesQuery(v.englishName, englishQ) ||
        (v.voterId && v.voterId.toLowerCase().includes(query.toLowerCase())) ||
        (v.houseNumber &&
          v.houseNumber.toLowerCase().includes(query.toLowerCase())) ||
        (v.name && v.name.toLowerCase().includes(query.toLowerCase()))
    );
  }

  items.sort((a, b) => {
    const diff =
      rankScore(b, query, englishQ, foldedQ) - rankScore(a, query, englishQ, foldedQ);
    if (diff !== 0) return diff;
    const wardCmp = (a.wardNumber || "").localeCompare(b.wardNumber || "");
    if (wardCmp !== 0) return wardCmp;
    return (a.name || "").localeCompare(b.name || "", "te");
  });

  items = items.slice(0, limit);

  return {
    items,
    total: items.length,
  };
}

export async function getVoterById(id: string) {
  return prisma.voter.findUnique({ where: { id } });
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
      .then((r) => Number(r[0]?.count ?? 0))
      .catch(() => 0),
  ]);

  return {
    voterCount,
    wardCount,
    photoCount,
    embeddingCount,
  };
}
