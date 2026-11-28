/**
 * Backfill englishName / englishRelativeName for existing voters.
 * Usage: node scripts/backfill-english-names.mjs
 */
import { PrismaClient } from "@prisma/client";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

// Inline transliteration (kept in sync with lib/utils/transliterate.ts)
const VOWELS = {
  "\u0C05": "a", "\u0C06": "aa", "\u0C07": "i", "\u0C08": "ii",
  "\u0C09": "u", "\u0C0A": "uu", "\u0C0B": "ru", "\u0C0E": "e",
  "\u0C0F": "ee", "\u0C10": "ai", "\u0C12": "o", "\u0C13": "oo", "\u0C14": "au",
};
const MATRAS = {
  "\u0C3E": "aa", "\u0C3F": "i", "\u0C40": "ii", "\u0C41": "u", "\u0C42": "uu",
  "\u0C43": "ru", "\u0C46": "e", "\u0C47": "ee", "\u0C48": "ai",
  "\u0C4A": "o", "\u0C4B": "oo", "\u0C4C": "au",
};
const CONSONANTS = {
  "\u0C15": "k", "\u0C16": "kh", "\u0C17": "g", "\u0C18": "gh", "\u0C19": "ng",
  "\u0C1A": "ch", "\u0C1B": "chh", "\u0C1C": "j", "\u0C1D": "jh", "\u0C1E": "ny",
  "\u0C1F": "t", "\u0C20": "th", "\u0C21": "d", "\u0C22": "dh", "\u0C23": "n",
  "\u0C24": "t", "\u0C25": "th", "\u0C26": "d", "\u0C27": "dh", "\u0C28": "n",
  "\u0C2A": "p", "\u0C2B": "ph", "\u0C2C": "b", "\u0C2D": "bh", "\u0C2E": "m",
  "\u0C2F": "y", "\u0C30": "r", "\u0C31": "r", "\u0C32": "l", "\u0C33": "l",
  "\u0C35": "v", "\u0C36": "sh", "\u0C37": "sh", "\u0C38": "s", "\u0C39": "h",
};
const VIRAMA = "\u0C4D";
const ANUSVARA = "\u0C02";
const VISARGA = "\u0C03";
const TELUGU_RE = /[\u0C00-\u0C7F]/;

function toEnglishName(input) {
  if (!input) return null;
  const text = input.normalize("NFKC").trim();
  if (!text) return null;
  if (!TELUGU_RE.test(text)) {
    const latin = text.replace(/[^A-Za-z0-9\s\-'.]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    return latin || null;
  }
  let out = "";
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === " " || ch === "\t" || ch === "\n") {
      if (!out.endsWith(" ")) out += " ";
      continue;
    }
    if (VOWELS[ch]) { out += VOWELS[ch]; continue; }
    if (CONSONANTS[ch]) {
      const cons = CONSONANTS[ch];
      const next = chars[i + 1];
      if (next === VIRAMA) { out += cons; i += 1; continue; }
      if (next && MATRAS[next]) { out += cons + MATRAS[next]; i += 1; continue; }
      out += cons + "a";
      continue;
    }
    if (ch === ANUSVARA) {
      const peek = chars[i + 1];
      out += peek && CONSONANTS[peek] && /[pb]/.test(CONSONANTS[peek]) ? "m" : "n";
      continue;
    }
    if (ch === VISARGA) { out += "h"; continue; }
    if (MATRAS[ch] || ch === VIRAMA) continue;
    if (/[A-Za-z0-9]/.test(ch)) { out += ch.toLowerCase(); continue; }
    if (/[\u0C66-\u0C6F]/.test(ch)) { out += String(ch.charCodeAt(0) - 0x0c66); continue; }
  }
  const cleaned = out.replace(/\s+/g, " ").trim().toLowerCase();
  return cleaned || null;
}

const prisma = new PrismaClient();

async function main() {
  const batch = 200;
  let skip = 0;
  let updated = 0;
  for (;;) {
    const rows = await prisma.voter.findMany({
      skip,
      take: batch,
      orderBy: { id: "asc" },
      select: { id: true, name: true, relativeName: true, englishName: true },
    });
    if (!rows.length) break;
    for (const row of rows) {
      const englishName = toEnglishName(row.name);
      const englishRelativeName = toEnglishName(row.relativeName);
      if (!englishName && !englishRelativeName) continue;
      await prisma.voter.update({
        where: { id: row.id },
        data: { englishName, englishRelativeName },
      });
      updated += 1;
    }
    skip += rows.length;
    console.log(`processed=${skip} updated=${updated}`);
    if (rows.length < batch) break;
  }
  console.log(`done updated=${updated}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
