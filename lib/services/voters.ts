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

export async function searchVoters(params: {
  q: string;
  ward: string;
  limit?: number;
}) {
  const { q, ward } = params;
  const limit = Math.min(params.limit ?? 5000, 10000);
  const where: Prisma.VoterWhereInput = {};

  if (ward && ward !== "all") {
    where.wardNumber = ward;
  }

  const query = q.trim();
  if (query) {
    const normalized = normalizeName(query) ?? query.toLowerCase();
    const englishQ = (toEnglishName(query) ?? normalized).toLowerCase();
    const foldedQ = phoneticFold(englishQ).replace(/\s+/g, "");
    const variants = spellingVariants(englishQ);
    const flex = hasLatinLetters(query) ? flexibleVowelRegex(englishQ) : null;
    const isLatin = hasLatinLetters(query);

    const or: Prisma.VoterWhereInput[] = [
      { name: { contains: query, mode: "insensitive" } },
      { normalizedName: { contains: normalized, mode: "insensitive" } },
      { voterId: { contains: query, mode: "insensitive" } },
      { houseNumber: { contains: query, mode: "insensitive" } },
    ];

    // Prefix match on English name tokens (avoids mid-word false hits)
    if (isLatin) {
      for (const variant of variants) {
        or.push({ englishName: { startsWith: variant, mode: "insensitive" } });
        or.push({ englishName: { contains: ` ${variant}`, mode: "insensitive" } });
        or.push({ englishRelativeName: { startsWith: variant, mode: "insensitive" } });
        or.push({ englishRelativeName: { contains: ` ${variant}`, mode: "insensitive" } });
      }
    } else {
      or.push({ relativeName: { contains: query, mode: "insensitive" } });
      or.push({ englishName: { contains: englishQ, mode: "insensitive" } });
    }

    if (flex) {
      const fuzzyIds =
        ward && ward !== "all"
          ? await prisma
              .$queryRawUnsafe<Array<{ id: string }>>(
                `
                SELECT id FROM voters
                WHERE ("englishName" ~* $1 OR "englishRelativeName" ~* $1)
                  AND "wardNumber" = $2
                LIMIT $3
                `,
                flex,
                ward,
                limit
              )
              .catch(() => [] as Array<{ id: string }>)
          : await prisma
              .$queryRawUnsafe<Array<{ id: string }>>(
                `
                SELECT id FROM voters
                WHERE "englishName" ~* $1 OR "englishRelativeName" ~* $1
                LIMIT $2
                `,
                flex,
                limit
              )
              .catch(() => [] as Array<{ id: string }>);

      if (fuzzyIds.length) {
        or.push({ id: { in: fuzzyIds.map((r) => r.id) } });
      }
    }

    where.OR = or;

    let items = await prisma.voter.findMany({
      where,
      take: Math.min(limit * 3, 15000),
      select: LIST_SELECT,
    });

    // Hard filter: Latin queries must match a name token (not random mid-string)
    if (isLatin && englishQ.length >= 2) {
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

  const [total, items] = await Promise.all([
    prisma.voter.count({ where }),
    prisma.voter.findMany({
      where,
      orderBy: [{ wardNumber: "asc" }, { serialNumber: "asc" }, { name: "asc" }],
      take: limit,
      select: LIST_SELECT,
    }),
  ]);

  return {
    items,
    total,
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
