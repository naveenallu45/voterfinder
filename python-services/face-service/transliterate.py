"""Telugu → Latin transliteration for English name search (mirrors lib/utils/transliterate.ts)."""

from __future__ import annotations

import re
import unicodedata
from typing import Optional

_VOWELS = {
    "\u0C05": "a",
    "\u0C06": "a",
    "\u0C07": "i",
    "\u0C08": "ee",
    "\u0C09": "u",
    "\u0C0A": "oo",
    "\u0C0B": "ru",
    "\u0C0E": "e",
    "\u0C0F": "e",
    "\u0C10": "ai",
    "\u0C12": "o",
    "\u0C13": "o",
    "\u0C14": "au",
}

_MATRAS = {
    "\u0C3E": "a",
    "\u0C3F": "i",
    "\u0C40": "ee",
    "\u0C41": "u",
    "\u0C42": "oo",
    "\u0C43": "ru",
    "\u0C46": "e",
    "\u0C47": "e",
    "\u0C48": "ai",
    "\u0C4A": "o",
    "\u0C4B": "o",
    "\u0C4C": "au",
}

_CONSONANTS = {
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
}

_VIRAMA = "\u0C4D"
_ANUSVARA = "\u0C02"
_VISARGA = "\u0C03"
_TELUGU_RE = re.compile(r"[\u0C00-\u0C7F]")


def has_telugu(text: str) -> bool:
    return bool(_TELUGU_RE.search(text or ""))


# Roll labels that must never appear inside a person's englishName.
_LABEL_WORDS = re.compile(
    r"\b("
    r"tamdi|tandri|thandri|thandi|tandriperu|peru|"
    r"father|mother|husband|wife|other|"
    r"bhartha|bharta|bharta|sreeperu|sriperu"
    r")\b",
    re.IGNORECASE,
)

# Cut Telugu name before relation labels if they leaked into the string.
_TELUGU_LABEL_CUT = re.compile(
    r"(?:తండ్రి+\s*పేరు|తల్లి\s*పేరు|భర్త\s*పేరు|తండ్రి+|తల్లి|భర్త|"
    r"Father'?s?\s*Name|Mother'?s?\s*Name|Husband'?s?\s*Name)",
    re.IGNORECASE,
)


def _strip_person_name(text: str) -> str:
    text = _TELUGU_LABEL_CUT.split(text, maxsplit=1)[0]
    return text.strip(" :-\n\t")


def _polish(name: str) -> str:
    name = re.sub(r"\s+", " ", name).strip().lower()
    name = _LABEL_WORDS.sub(" ", name)
    name = re.sub(r"\s+", " ", name).strip()
    name = re.sub(r"([aeiou])\1{2,}", r"\1\1", name)
    name = re.sub(r"\b(sree|sri|shri)\b", "sri", name)
    name = re.sub(r"\b(raavu|raav)\b", "rao", name)
    name = re.sub(r"\b(muurti|moorti)\b", "murti", name)
    # Common AP surname spellings
    name = re.sub(r"\ballu\b", "allu", name)
    name = re.sub(r"\balu\b", "allu", name)
    name = re.sub(r"\bappala\b", "appala", name)
    name = re.sub(r"\bsatyanaaraayana\b", "satyanarayana", name)
    name = re.sub(r"\bsatanarayana\b", "satyanarayana", name)
    return name


def to_english_name(input_text: Optional[str]) -> Optional[str]:
    if not input_text:
        return None
    text = unicodedata.normalize("NFKC", input_text).strip()
    text = _strip_person_name(text)
    if not text:
        return None

    if not has_telugu(text):
        latin = re.sub(r"[^A-Za-z0-9\s\-'.]", " ", text)
        latin = re.sub(r"\s+", " ", latin).strip().lower()
        return _polish(latin) if latin else None

    out: list[str] = []
    chars = list(text)
    i = 0
    while i < len(chars):
        ch = chars[i]
        if ch in (" ", "\t", "\n"):
            if not out or out[-1] != " ":
                out.append(" ")
            i += 1
            continue
        if ch in _VOWELS:
            out.append(_VOWELS[ch])
            i += 1
            continue
        if ch in _CONSONANTS:
            cons = _CONSONANTS[ch]
            nxt = chars[i + 1] if i + 1 < len(chars) else None
            if nxt == _VIRAMA:
                out.append(cons)
                i += 2
                continue
            if nxt in _MATRAS:
                out.append(cons + _MATRAS[nxt])
                i += 2
                while i < len(chars) and chars[i] == nxt:
                    i += 1
                continue
            out.append(cons + "a")
            i += 1
            continue
        if ch == _ANUSVARA:
            nxt = chars[i + 1] if i + 1 < len(chars) else None
            if not nxt or nxt == " " or nxt not in _CONSONANTS:
                out.append("m")
            else:
                next_cons = _CONSONANTS[nxt]
                out.append("n" if next_cons[:1] in "kgcjttddpb" else "m")
            i += 1
            continue
        if ch == _VISARGA:
            out.append("h")
            i += 1
            continue
        if ch in _MATRAS or ch == _VIRAMA:
            i += 1
            continue
        if re.match(r"[A-Za-z]", ch):
            out.append(ch.lower())
            i += 1
            continue
        # Skip Telugu digits / OCR junk — never bake "3" into names (అలు౩)
        if "\u0C66" <= ch <= "\u0C6F" or re.match(r"[0-9]", ch):
            i += 1
            continue
        i += 1

    cleaned = _polish("".join(out))
    return cleaned or None
