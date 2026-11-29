/**
 * Telugu → Latin for name search / display.
 * Prefers common English spellings (naveen, not naviin).
 */

const VOWELS: Record<string, string> = {
  "\u0C05": "a",
  "\u0C06": "a", // ఆ → a (search-friendly; fuzzy covers aa)
  "\u0C07": "i",
  "\u0C08": "ee", // ఈ → ee (Naveen-style)
  "\u0C09": "u",
  "\u0C0A": "oo",
  "\u0C0B": "ru",
  "\u0C0E": "e",
  "\u0C0F": "e",
  "\u0C10": "ai",
  "\u0C12": "o",
  "\u0C13": "o",
  "\u0C14": "au",
};

const MATRAS: Record<string, string> = {
  "\u0C3E": "a", // ా
  "\u0C3F": "i", // ి
  "\u0C40": "ee", // ీ  (నవీన్ → naveen)
  "\u0C41": "u", // ు
  "\u0C42": "oo", // ూ
  "\u0C43": "ru",
  "\u0C46": "e", // ె
  "\u0C47": "e", // ే
  "\u0C48": "ai",
  "\u0C4A": "o", // ొ
  "\u0C4B": "o", // ో
  "\u0C4C": "au",
};

const CONSONANTS: Record<string, string> = {
  "\u0C15": "k",
  "\u0C16": "kh",
  "\u0C17": "g",
  "\u0C18": "gh",
  "\u0C19": "n",
  "\u0C1A": "ch",
  "\u0C1B": "ch",
  "\u0C1C": "j",
  "\u0C1D": "jh",
  "\u0C1E": "n",
  "\u0C1F": "t",
  "\u0C20": "t",
  "\u0C21": "d",
  "\u0C22": "d",
  "\u0C23": "n",
  "\u0C24": "t",
  "\u0C25": "th",
  "\u0C26": "d",
  "\u0C27": "dh",
  "\u0C28": "n",
  "\u0C2A": "p",
  "\u0C2B": "p",
  "\u0C2C": "b",
  "\u0C2D": "bh",
  "\u0C2E": "m",
  "\u0C2F": "y",
  "\u0C30": "r",
  "\u0C31": "r",
  "\u0C32": "l",
  "\u0C33": "l",
  "\u0C35": "v",
  "\u0C36": "sh",
  "\u0C37": "sh",
  "\u0C38": "s",
  "\u0C39": "h",
};

const VIRAMA = "\u0C4D";
const ANUSVARA = "\u0C02";
const VISARGA = "\u0C03";
const TELUGU_RE = /[\u0C00-\u0C7F]/;
/** Zero-width / nukta / length-mark noise from OCR */
const IGNORE = /[\u0C01\u0C3C\u0C4D\u0C55\u0C56\u200C\u200D\uFEFF]/;

export function hasTelugu(text: string): boolean {
  return TELUGU_RE.test(text);
}

export function hasLatinLetters(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

const LABEL_WORDS =
  /\b(tamdi|tandri|thandri|thandi|tandriperu|peru|father|mother|husband|wife|other|bhartha|bharta)\b/gi;

const TELUGU_LABEL_CUT =
  /(?:తండ్రి+\s*పేరు|తల్లి\s*పేరు|భర్త\s*పేరు|తండ్రి+|తల్లి|భర్త|Father'?s?\s*Name|Mother'?s?\s*Name|Husband'?s?\s*Name)/i;

function stripPersonName(text: string): string {
  return text.split(TELUGU_LABEL_CUT)[0]?.trim() ?? "";
}

function polishEnglish(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(LABEL_WORDS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([aeiou])\1{2,}/g, "$1$1")
    .replace(/\b(sree|sri|shri)\b/g, "sri")
    .replace(/\b(raavu|raav)\b/g, "rao")
    .replace(/\b(muurti|moorti)\b/g, "murti")
    .replace(/\b(alu|allu)\b/g, "allu")
    .replace(/\bsatanarayana\b/g, "satyanarayana");
}

/** Transliterate Telugu (and pass through Latin) into lowercase Latin. */
export function toEnglishName(input: string | null | undefined): string | null {
  if (!input) return null;
  let text = input.normalize("NFKC").trim();
  text = stripPersonName(text);
  if (!text) return null;

  if (!hasTelugu(text)) {
    const latin = text
      .replace(/[^A-Za-z\s\-'.]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    return latin ? polishEnglish(latin) : null;
  }

  let out = "";
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch === " " || ch === "\t" || ch === "\n") {
      if (!out.endsWith(" ")) out += " ";
      continue;
    }
    // Skip OCR junk (not anusvara / visarga / virama — those are handled below)
    if (ch !== VIRAMA && ch !== ANUSVARA && ch !== VISARGA && IGNORE.test(ch)) {
      continue;
    }
    if (VOWELS[ch]) {
      out += VOWELS[ch];
      continue;
    }
    if (CONSONANTS[ch]) {
      const cons = CONSONANTS[ch]!;
      const next = chars[i + 1];
      if (next === VIRAMA) {
        out += cons;
        i += 1;
        // skip further virama stacks noise
        continue;
      }
      if (next && MATRAS[next]) {
        out += cons + MATRAS[next];
        i += 1;
        // drop repeated same matra from OCR (ాా)
        while (chars[i + 1] && chars[i + 1] === next) i += 1;
        continue;
      }
      out += cons + "a";
      continue;
    }
    if (ch === ANUSVARA) {
      const peek = chars[i + 1];
      if (!peek || peek === " " || !CONSONANTS[peek]) {
        out += "m"; // లాలం → lalam
      } else {
        const nextCons = CONSONANTS[peek]!;
        out += /[kgcjttddpb]/.test(nextCons[0]!) ? "n" : "m";
      }
      continue;
    }
    if (ch === VISARGA) {
      out += "h";
      continue;
    }
    if (MATRAS[ch] || ch === VIRAMA) continue;
    if (/[A-Za-z]/.test(ch)) {
      out += ch.toLowerCase();
      continue;
    }
    // Skip Telugu/ASCII digits — OCR often injects ౩ into names
    if (/[0-9\u0C66-\u0C6F]/.test(ch)) {
      continue;
    }
  }

  const cleaned = polishEnglish(out);
  return cleaned || null;
}
