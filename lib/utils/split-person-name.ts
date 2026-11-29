/**
 * Split mashed "person + father/husband label + relative" blobs
 * that older imports stored in a single `name` / `englishName` field.
 */

const TELUGU_LABEL =
  /\s*(?:తం[\u0C00-\u0C7F\u0900-\u097F]{0,8}\s*పేరు|తల్లి\s*పేరు|భర[\u0C00-\u0C7F\u0900-\u097F]{0,6}\s*పేరు|తండ్రి+|భర్త)\s*/u;

const ENGLISH_LABEL =
  /\s+(?:tamdi|tandri|thandri|thandi|bhara|bhartha|bharta)\s+(?:peru\s+)?/i;

export type SplitPersonName = {
  name: string | null;
  englishName: string | null;
  relativeName: string | null;
  englishRelativeName: string | null;
  relationType: string | null;
};

function relationFromBlob(blob: string): string | null {
  if (/భర|husband|bhara|bhartha/i.test(blob)) return "Husband";
  if (/తల్లి|mother/i.test(blob)) return "Mother";
  if (/తం|father|tamdi|tandri/i.test(blob)) return "Father";
  return null;
}

function scrubDevanagari(s: string): string {
  return s.replace(/[\u0900-\u097F]+/g, "").replace(/\s+/g, " ").trim();
}

export function splitPersonAndRelative(input: {
  name?: string | null;
  englishName?: string | null;
  relativeName?: string | null;
  englishRelativeName?: string | null;
  relationType?: string | null;
}): SplitPersonName {
  let name = input.name?.trim() || null;
  let englishName = input.englishName?.trim() || null;
  let relativeName = input.relativeName?.trim() || null;
  let englishRelativeName = input.englishRelativeName?.trim() || null;
  let relationType = input.relationType?.trim() || null;

  if (name) name = scrubDevanagari(name) || name;

  // Already separate — keep, but scrub Devanagari from display strings.
  if (relativeName || englishRelativeName) {
    return {
      name,
      englishName,
      relativeName,
      englishRelativeName,
      relationType,
    };
  }

  if (name && TELUGU_LABEL.test(name)) {
    const parts = name.split(TELUGU_LABEL);
    relationType = relationType || relationFromBlob(name);
    name = scrubDevanagari(parts[0] || "") || null;
    relativeName = scrubDevanagari(parts.slice(1).join(" ").trim()) || null;
  }

  if (englishName && ENGLISH_LABEL.test(englishName)) {
    const parts = englishName.split(ENGLISH_LABEL);
    relationType = relationType || relationFromBlob(englishName) || "Father";
    englishName = (parts[0] || "").trim() || null;
    englishRelativeName = (parts.slice(1).join(" ").replace(/^peru\s+/i, "").trim()) || null;
  }

  return {
    name,
    englishName,
    relativeName,
    englishRelativeName,
    relationType,
  };
}
