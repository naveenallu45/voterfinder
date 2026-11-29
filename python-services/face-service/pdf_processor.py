"""
Modular PDF processing pipeline for voter electoral rolls.

Does not assume a fixed layout. Extracts:
- page text (native or OCR)
- embedded images
- heuristic voter field candidates
- ward references when present

After the real PDF is available, tune `record_parser.py` patterns.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field, asdict
from typing import Any, Callable, Optional

import fitz  # PyMuPDF
import numpy as np

from ocr_engine import ocr_image
from image_processing import encode_jpeg, resize_max

logger = logging.getLogger("pdf_processor")


def _pdf_workers(requested: Optional[int] = None) -> int:
    if requested is not None and requested > 0:
        return max(1, min(16, requested))
    env = os.getenv("IMPORT_PDF_WORKERS", "").strip()
    if env.isdigit():
        return max(1, min(16, int(env)))
    cpus = os.cpu_count() or 4
    return max(2, min(8, cpus))


@dataclass
class ExtractedVoter:
    name: Optional[str] = None
    voter_id: Optional[str] = None
    relative_name: Optional[str] = None
    relation_type: Optional[str] = None
    house_number: Optional[str] = None
    age: Optional[int] = None
    gender: Optional[str] = None
    ward_number: Optional[str] = None
    part_number: Optional[str] = None
    serial_number: Optional[str] = None
    address: Optional[str] = None
    assembly_constituency: Optional[str] = None
    page_number: int = 0
    photo_bytes: Optional[bytes] = None
    raw_text: str = ""
    raw_data: dict[str, Any] = field(default_factory=dict)


def pdf_available() -> bool:
    try:
        import fitz  # noqa: F401

        return True
    except Exception:  # noqa: BLE001
        return False


def open_pdf(path: str) -> fitz.Document:
    return fitz.open(path)


def page_has_text(page: fitz.Page, min_chars: int = 40) -> bool:
    text = page.get_text("text") or ""
    return len(text.strip()) >= min_chars


def extract_page_text(page: fitz.Page, dpi: int = 200) -> dict[str, Any]:
    native = page.get_text("text") or ""
    blocks = page.get_text("blocks") or []
    used_ocr = False
    ocr_meta: dict[str, Any] = {}

    if len(native.strip()) < 40:
        # Likely scanned — render and OCR
        zoom = dpi / 72.0
        mat = fitz.Matrix(zoom, zoom)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        # Pixmap is RGB
        import cv2

        bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        ocr_meta = ocr_image(bgr)
        native = ocr_meta.get("text") or ""
        used_ocr = True

    return {
        "text": native,
        "blocks": [
            {
                "x0": b[0],
                "y0": b[1],
                "x1": b[2],
                "y1": b[3],
                "text": b[4] if len(b) > 4 else "",
            }
            for b in blocks
            if isinstance(b, (list, tuple)) and len(b) >= 5
        ],
        "used_ocr": used_ocr,
        "ocr": ocr_meta,
    }


def _is_voter_photo_candidate(
    pixel_w: int,
    pixel_h: int,
    display_w: float,
    display_h: float,
) -> bool:
    """
    Keep ID-card portraits; drop icons, logos, and page backgrounds.

    Prefer on-page display aspect when available — some rolls embed tall
    decoded bitmaps (e.g. 457×1024) that still display as normal portraits.
    """
    if pixel_w < 48 or pixel_h < 48:
        return False
    if pixel_w > 2200 and pixel_h > 2200:
        return False

    # Wide header / emblem strips (common on pages 1–2)
    if display_w > 0 and display_h > 0:
        display_ratio = display_h / max(display_w, 1.0)
        if display_w >= 280 and display_ratio < 0.55:
            return False
        if 0.45 <= display_ratio <= 3.2:
            return True

    pixel_ratio = pixel_h / max(pixel_w, 1)
    # Intrinsic pixels: allow taller embeds that previously got dropped (~2.2+)
    return 0.5 <= pixel_ratio <= 3.2


def extract_embedded_images(doc: fitz.Document, page: fitz.Page) -> list[dict[str, Any]]:
    """
    Extract voter-photo candidates with page positions.
    One placement rect → one candidate (same xref can appear in multiple slots).
    Sorted top→bottom, left→right so they align with reading-order text blocks.
    """
    candidates: list[dict[str, Any]] = []
    for img in page.get_images(full=True):
        xref = img[0]
        try:
            data = None
            w = h = 0
            try:
                pix = fitz.Pixmap(doc, xref)
                if pix.n - pix.alpha >= 4:  # CMYK → RGB
                    pix = fitz.Pixmap(fitz.csRGB, pix)
                w, h = int(pix.width), int(pix.height)
                data = pix.tobytes("png")
                pix = None
            except Exception:  # noqa: BLE001
                base = doc.extract_image(xref)
                data = base.get("image")
                w = int(base.get("width") or 0)
                h = int(base.get("height") or 0)
            if not data:
                continue

            rects: list[Any] = []
            try:
                rects = list(page.get_image_rects(xref) or [])
            except Exception:  # noqa: BLE001
                rects = []

            placements: list[tuple[float, float, float, float]]
            if rects:
                placements = [
                    (float(r.y0), float(r.x0), float(r.y1), float(r.x1)) for r in rects
                ]
            else:
                # Unknown position — keep if intrinsic looks like a photo
                placements = [(1e9, 1e9, 1e9, 1e9)]

            for y0, x0, y1, x1 in placements:
                display_w = max(0.0, x1 - x0) if x0 < 1e8 else 0.0
                display_h = max(0.0, y1 - y0) if y0 < 1e8 else 0.0
                if not _is_voter_photo_candidate(w, h, display_w, display_h):
                    continue
                candidates.append(
                    {
                        "xref": xref,
                        "data": data,
                        "y0": y0,
                        "x0": x0,
                        "y1": y1,
                        "x1": x1,
                        "cy": (y0 + y1) / 2.0,
                        "cx": (x0 + x1) / 2.0,
                    }
                )
        except Exception as exc:  # noqa: BLE001
            logger.debug("image extract failed xref=%s: %s", xref, exc)

    # Reading order on electoral rolls: top-to-bottom, then left-to-right
    candidates.sort(key=lambda c: (round(c["y0"] / 20.0), c["x0"]))
    return candidates


def _epic_from_chunk(chunk: str) -> Optional[str]:
    """EPIC is at the end of AP SEC cards — prefer the last match in the chunk."""
    matches = list(EPIC_RE.finditer(chunk or ""))
    if not matches:
        matches = list(EPIC_RE_LOOSE.finditer(chunk or ""))
    if not matches:
        return None
    return matches[-1].group(1).upper()


def _text_chunk_anchor(page: fitz.Page, chunk: str, fallback_index: int) -> tuple[float, float]:
    """Locate a text chunk on the page (prefer EPIC id) for photo pairing."""
    epic = _epic_from_chunk(chunk)
    if epic:
        try:
            hits = page.search_for(epic)
            if hits:
                # Last hit is safest if the id somehow repeats; usually one.
                r = hits[-1]
                return float(r.y0 + r.y1) / 2.0, float(r.x0)
        except Exception:  # noqa: BLE001
            pass
    for line in chunk.splitlines():
        line = line.strip()
        if len(line) >= 4 and not re.match(r"^[A-Z]{2,5}\d{4,10}$", line):
            try:
                hits = page.search_for(line[:40])
                if hits:
                    r = hits[0]
                    return float(r.y0 + r.y1) / 2.0, float(r.x0)
            except Exception:  # noqa: BLE001
                break
    return float(fallback_index * 1000), 0.0


def _reading_order_key(y: float, x: float, row_bin: float = 18.0) -> tuple[float, float]:
    return (round(y / row_bin), x)


def _pair_photos_to_chunks(
    page: fitz.Page,
    chunks: list[str],
    images: list[dict[str, Any]],
) -> list[Optional[bytes]]:
    """
    Assign each voter text chunk its own card photo.

    Production strategy for AP SEC 3×N grids:
    1. When EPIC-bearing cards and portrait count match (±0), zip by reading order
       (top→bottom, left→right). This avoids nearest-neighbor stealing across columns.
    2. Otherwise fall back to same-row / photo-to-the-right spatial matching.
    Never greedy-fill leftovers — wrong neighbor faces are worse than missing photos.
    """
    if not chunks:
        return []
    if not images:
        return [None] * len(chunks)

    page_h = float(page.rect.height or 1)
    page_w = float(page.rect.width or 1)
    anchors = [_text_chunk_anchor(page, chunk, i) for i, chunk in enumerate(chunks)]
    epic_idxs = [i for i, ch in enumerate(chunks) if _epic_from_chunk(ch)]
    assigned: list[Optional[bytes]] = [None] * len(chunks)

    # --- Fast path: regular grid (typical full page = 27 cards / 27 photos) ---
    if epic_idxs and abs(len(epic_idxs) - len(images)) <= 0:
        epic_order = sorted(
            epic_idxs, key=lambda i: _reading_order_key(anchors[i][0], anchors[i][1])
        )
        img_order = sorted(
            range(len(images)),
            key=lambda j: _reading_order_key(images[j]["cy"], images[j]["cx"]),
        )
        # Sanity: median |dy| between paired epic/photo should stay on-card
        dys = [
            abs(anchors[ci][0] - images[ij]["cy"])
            for ci, ij in zip(epic_order, img_order)
        ]
        dys.sort()
        median_dy = dys[len(dys) // 2] if dys else 999.0
        if median_dy <= page_h * 0.08:
            for ci, ij in zip(epic_order, img_order):
                assigned[ci] = images[ij]["data"]
            return assigned

    # --- Spatial fallback ---
    order = sorted(range(len(chunks)), key=lambda i: _reading_order_key(anchors[i][0], anchors[i][1]))
    unused = list(range(len(images)))
    max_row_delta = page_h * 0.10
    max_dist = page_h * 0.20

    for ci in order:
        if not _epic_from_chunk(chunks[ci]):
            continue
        ay, ax = anchors[ci]
        if not unused:
            break
        best_j = None
        best_score = None
        for j in unused:
            img = images[j]
            dy = abs(img["cy"] - ay)
            dx = img["cx"] - ax
            # Same card: portrait sits to the right of the EPIC/text block
            if dx < -page_w * 0.05:
                continue
            if dy > max_row_delta * 1.6:
                continue
            right_bonus = 0.0 if dx >= 0 else page_w * 0.08
            row_penalty = 0.0 if dy <= max_row_delta else (dy - max_row_delta) * 5.0
            score = dy * 4.0 + abs(dx) * 0.35 + right_bonus + row_penalty
            if best_score is None or score < best_score:
                best_score = score
                best_j = j
        if best_j is None or best_score is None or best_score > max_dist:
            continue
        assigned[ci] = images[best_j]["data"]
        unused.remove(best_j)

    return assigned


def render_page_jpeg(page: fitz.Page, dpi: int = 150) -> bytes:
    zoom = dpi / 72.0
    mat = fitz.Matrix(zoom, zoom)
    pix = page.get_pixmap(matrix=mat, alpha=False)
    import cv2

    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
    bgr = resize_max(bgr, 1600)
    return encode_jpeg(bgr, quality=85)


# --- Field heuristics (tunable) ---

EPIC_RE = re.compile(r"\b([A-Z]{3}[0-9]{7})\b")
# Broader EPIC-like patterns used in some states
EPIC_RE_LOOSE = re.compile(r"\b([A-Z]{2,5}[0-9]{4,10})\b")
AGE_RE = re.compile(r"(?:Age|వయసు|వయస్సు)\s*[:\-–]?\s*(\d{1,3})", re.IGNORECASE)
HOUSE_RE = re.compile(
    r"(?:House\s*(?:No\.?|Number)|ఇంటి\s*(?:నెంబర్|నె౦బర్|నెం|నం|సంఖ్య))"
    r"\s*[:\-–]?\s*([A-Za-z0-9][A-Za-z0-9\-\/]*)",
    re.IGNORECASE,
)
# AP SEC Telugu rolls use "వార్డు నె౦బరు : 1" (Telugu digit zero ౦ in "number")
_WARD_NUM_WORD = r"(?:No\.?|Nos?\.?|Number|#|నెంబరు|నె౦బరు|నెంబర్|నె౦బర్|నెం\.?|నం\.?)"
WARD_RE = re.compile(
    rf"(?:Ward|వార్డు)\s*(?:{_WARD_NUM_WORD})?\s*[:\-–]?\s*([0-9]{{1,4}})",
    re.IGNORECASE,
)
PART_RE = re.compile(
    rf"(?:Part|భాగం)\s*(?:{_WARD_NUM_WORD})?\s*[:\-–]?\s*([0-9]{{1,5}})",
    re.IGNORECASE,
)
SERIAL_RE = re.compile(
    r"(?:Sl\.?\s*No\.?|Serial|క్రమ\s*సంఖ్య|"
    r"గ్రా[ాా]?\s*\.?\s*పం\.?\s*ఓ\.?\s*జా\.?\s*వ\.?\s*సం\.?)"
    r"[\s.:\-–]*([0-9]{1,5})",
    re.IGNORECASE | re.DOTALL,
)
# Relation labels — include OCR/font-corrupt forms (తంऴడి, భరफ, Devanagari mix-ins).
_RELATION_LABEL = (
    r"(?:Father'?s?\s*Name|Mother'?s?\s*Name|Husband'?s?\s*Name|Other'?s?\s*Name|"
    r"తం[\u0C00-\u0C7F\u0900-\u097F]{0,6}\s*పేరు|"  # తండ్రి పేరు / తంऴడి పేరు
    r"తల్లి\s*పేరు|భర[\u0C00-\u0C7F\u0900-\u097F]{0,4}\s*పేరు|"  # భర్త / భరफ పేరు
    r"తండ్రి+|తల్లి|భర్త)"
)
_NEXT_FIELD = (
    rf"(?:Father|Mother|Husband|Other|Age|Gender|Sex|House|Ward|Part|"
    rf"తం|తల్లి|భర|వయసు|వయస్సు|లింగ|ఇంటి|ఓటరు\s*ఐడి|గ్రా|"
    rf"{_RELATION_LABEL})"
)
# Do NOT match bare పేరు — that steals "తండ్రి పేరు" / "భర్త పేరు".
NAME_RE = re.compile(
    rf"(?:Elector'?s?\s*Name|ఓటరు\s*పేరు)\s*[:\-–]?\s*(.+?)"
    rf"(?=\n\s*{_NEXT_FIELD}|\s+{_RELATION_LABEL}|\Z)",
    re.IGNORECASE | re.DOTALL,
)
RELATIVE_RE = re.compile(
    rf"(?:Father'?s?\s*Name|Mother'?s?\s*Name|Husband'?s?\s*Name|Other'?s?\s*Name|"
    rf"తం[\u0C00-\u0C7F\u0900-\u097F]{{0,6}}\s*పేరు|"
    rf"తల్లి\s*పేరు|భర[\u0C00-\u0C7F\u0900-\u097F]{{0,4}}\s*పేరు|"
    rf"తండ్రి+|తల్లి|భర్త)\s*(?:పేరు|Name)?\s*[:\-–]?\s*(.+?)"
    rf"(?=\n\s*{_NEXT_FIELD}|\Z)",
    re.IGNORECASE | re.DOTALL,
)
# Split mashed "name + father/husband label + relative" blobs (import + repair).
_NAME_LABEL_CUT = re.compile(
    rf"(?:"
    rf"\s*(?:{_RELATION_LABEL})\s*|"
    rf"\s+తం[\u0C00-\u0C7F\u0900-\u097F]{{0,8}}\s*పేరు\s*|"
    rf"\s+భర[\u0C00-\u0C7F\u0900-\u097F]{{0,6}}\s*పేరు\s*"
    rf")",
    re.IGNORECASE,
)
_EN_LABEL_CUT = re.compile(
    r"\s+(?:tamdi|tandri|thandri|thandi|bhara|bhartha|bharta)\s+(?:peru\s+)?",
    re.IGNORECASE,
)
GENDER_RE = re.compile(
    r"(?:Gender|Sex|లింగం|లింగము)\s*[:\-–]?\s*"
    r"(Male|Female|M|F|పు|స్త్రీ|స్\s*త్రీ|మహిళ)",
    re.IGNORECASE,
)


def _clean_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.replace("\x00", "").replace("\ufeff", "")
    # Drop Devanagari / odd script mix-ins from broken PDF fonts ("Hindi" glyphs).
    cleaned = re.sub(r"[\u0900-\u097F]+", "", cleaned)
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned or None


def split_name_and_relative(
    blob: Optional[str],
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """
    Split a mashed 'person + father/husband label + relative' string.
    Returns (name, relative_name, relation_type).
    """
    if not blob:
        return None, None, None
    text = _clean_text(blob) or ""
    if not text:
        return None, None, None

    rel_type: Optional[str] = None
    low = text.lower()
    if re.search(r"భర|husband|bhara|bhartha", text, re.I):
        rel_type = "Husband"
    elif re.search(r"తల్లి|mother", text, re.I):
        rel_type = "Mother"
    elif re.search(r"తం|father|tamdi|tandri", text, re.I):
        rel_type = "Father"

    parts = _NAME_LABEL_CUT.split(text, maxsplit=1)
    if len(parts) < 2:
        # English mashed forms: "appala allu tamdi peru ramayya"
        parts = _EN_LABEL_CUT.split(text, maxsplit=1)
        if len(parts) == 2:
            if not rel_type:
                rel_type = "Father"
            name = _clean_text(parts[0])
            rel = _clean_text(re.sub(r"^(?:peru\s+)", "", parts[1], flags=re.I))
            return name, rel, rel_type
        return _clean_text(text), None, None

    name = _clean_text(parts[0])
    rel = _clean_text(parts[1])
    # Relative side may still start with "పేరు :" residue
    if rel:
        rel = re.sub(r"^(?:పేరు|Name)\s*[:\-–]?\s*", "", rel, flags=re.I).strip()
        rel = _clean_text(rel)
    return name, rel, rel_type


def parse_voter_fields(text: str, page_number: int, ward_hint: Optional[str] = None) -> dict[str, Any]:
    # PDF text sometimes embeds NUL bytes which break Postgres string literals.
    text = _clean_text(text) or ""
    fields: dict[str, Any] = {"page_number": page_number, "raw_text_snippet": text[:2000]}

    epic = _epic_from_chunk(text)
    if epic:
        fields["voter_id"] = epic

    m = AGE_RE.search(text)
    if m:
        age = int(m.group(1))
        if 18 <= age <= 120:
            fields["age"] = age

    m = GENDER_RE.search(text)
    if m:
        g = re.sub(r"\s+", "", m.group(1).lower())
        if g in ("m", "male", "పు") or g.startswith("పు"):
            fields["gender"] = "Male"
        elif g in ("f", "female", "స్త్రీ", "మహిళ") or "త్రీ" in g or "మహిళ" in g:
            fields["gender"] = "Female"
        else:
            fields["gender"] = m.group(1).strip()

    m = HOUSE_RE.search(text)
    if m:
        fields["house_number"] = _clean_text(m.group(1))

    m = WARD_RE.search(text)
    if m:
        fields["ward_number"] = m.group(1).strip()
    elif ward_hint:
        fields["ward_number"] = ward_hint

    m = PART_RE.search(text)
    if m:
        fields["part_number"] = m.group(1).strip()

    m = SERIAL_RE.search(text)
    if m:
        fields["serial_number"] = m.group(1).strip()

    def _field_value(raw: str) -> str:
        """Join continued name lines until the next labeled field."""
        lines: list[str] = []
        for line in raw.splitlines():
            s = line.strip().strip(":").strip()
            if not s:
                if lines:
                    break
                continue
            if re.match(rf"^(?:{_NEXT_FIELD})", s, re.IGNORECASE):
                break
            if re.fullmatch(r"[\d\W_]+", s):
                continue
            # Cut mid-line if a relation label leaked into the same line
            cut = _NAME_LABEL_CUT.split(s, maxsplit=1)[0].strip()
            if not cut:
                break
            lines.append(cut)
            if _NAME_LABEL_CUT.search(s):
                break
            if len(lines) >= 3:
                break
        joined = _clean_text(" ".join(lines)) or ""
        # Final guard: never keep "name + father name …" blobs
        joined = _NAME_LABEL_CUT.split(joined, maxsplit=1)[0].strip()
        return joined

    m = NAME_RE.search(text)
    if m:
        name = _field_value(m.group(1))
        if 1 < len(name) < 120:
            fields["name"] = name

    m = RELATIVE_RE.search(text)
    if m:
        rel = _field_value(m.group(1))
        if 1 < len(rel) < 120:
            fields["relative_name"] = rel
            low = m.group(0).lower()
            if "father" in low or "తం" in m.group(0):
                fields["relation_type"] = "Father"
            elif "mother" in low or "తల్లి" in low:
                fields["relation_type"] = "Mother"
            elif "husband" in low or "భర" in m.group(0):
                fields["relation_type"] = "Husband"
            else:
                fields["relation_type"] = "Other"

    # Safety: if name still contains a relation label, split it.
    if fields.get("name") and (
        _NAME_LABEL_CUT.search(fields["name"]) or _EN_LABEL_CUT.search(fields["name"])
    ):
        n, r, rt = split_name_and_relative(fields["name"])
        if n:
            fields["name"] = n
        if r and not fields.get("relative_name"):
            fields["relative_name"] = r
        if rt and not fields.get("relation_type"):
            fields["relation_type"] = rt

    return fields


def split_page_into_record_texts(text: str) -> list[str]:
    """
    Split a page into one text block per voter card.

    AP SEC rolls put the EPIC at the *end* of each card (after name/age/house).
    Splitting *before* the EPIC incorrectly pairs the previous ID with the next
    person's name — every detail/photo looks mismatched. Split *after* each EPIC
    so name fields stay with their own ID.
    """
    if not text.strip():
        return []

    # Prefer strict EPIC (3 letters + 7 digits); fall back to loose if needed.
    matches = list(EPIC_RE.finditer(text))
    if len(matches) < 2:
        matches = list(EPIC_RE_LOOSE.finditer(text))

    if matches:
        chunks: list[str] = []
        prev = 0
        for m in matches:
            chunk = text[prev : m.end()].strip()
            prev = m.end()
            if chunk:
                chunks.append(chunk)
        # Page footer after the last EPIC is not a voter card.
        return chunks

    # Fallback: split by blank lines
    return [c.strip() for c in re.split(r"\n\s*\n", text) if c.strip()]


def detect_ward_from_text(text: str) -> Optional[str]:
    """Pick ward from page header / body. Prefers an explicit 'వార్డు నెంబరు' hit."""
    matches = list(WARD_RE.finditer(text or ""))
    if not matches:
        return None
    # Prefer matches near the top of the page (header)
    header = (text or "")[:800]
    for m in matches:
        if m.group(0) in header or m.start() < 800:
            return m.group(1).strip()
    return matches[0].group(1).strip()


ProgressCallback = Callable[[dict[str, Any]], None]


def _voters_from_page(
    doc: fitz.Document,
    page: fitz.Page,
    page_number: int,
    ward_hint: Optional[str],
) -> tuple[list[ExtractedVoter], Optional[str]]:
    text_info = extract_page_text(page)
    text = _clean_text(text_info["text"]) or ""
    page_ward = detect_ward_from_text(text) or ward_hint
    images = extract_embedded_images(doc, page)
    chunks = split_page_into_record_texts(text)
    voters: list[ExtractedVoter] = []

    # Production: never invent photo-only stub voters (wrong faces cascade).
    if not chunks:
        return voters, page_ward

    photos = _pair_photos_to_chunks(page, chunks, images)
    paired = sum(1 for p in photos if p)

    for i, chunk in enumerate(chunks):
        fields = parse_voter_fields(chunk, page_number, page_ward)
        photo = photos[i] if i < len(photos) else None
        voter_id = fields.get("voter_id")
        # Require an EPIC — header/footer fragments must not become voters.
        if not voter_id:
            continue
        voters.append(
            ExtractedVoter(
                name=_clean_text(fields.get("name")),
                voter_id=voter_id,
                relative_name=_clean_text(fields.get("relative_name")),
                relation_type=fields.get("relation_type"),
                house_number=_clean_text(fields.get("house_number")),
                age=fields.get("age"),
                gender=fields.get("gender"),
                ward_number=_clean_text(fields.get("ward_number") or page_ward),
                part_number=_clean_text(fields.get("part_number")),
                serial_number=_clean_text(fields.get("serial_number")),
                address=_clean_text(fields.get("address")),
                assembly_constituency=_clean_text(fields.get("assembly_constituency")),
                page_number=page_number,
                photo_bytes=photo,
                raw_text=(chunk or "")[:4000],
                raw_data={
                    "fields": fields,
                    "used_ocr": text_info.get("used_ocr"),
                    "photo_paired": photo is not None,
                    "page_photos": len(images),
                    "page_paired": paired,
                },
            )
        )

    return voters, page_ward


def _process_page_range(
    pdf_path: str,
    page_indices: list[int],
    on_page: Optional[Callable[[tuple[int, list[ExtractedVoter], Optional[str], Optional[str]]], None]] = None,
) -> list[tuple[int, list[ExtractedVoter], Optional[str], Optional[str]]]:
    """One Document per worker; process assigned pages."""
    if not page_indices:
        return []
    doc = fitz.open(pdf_path)
    out: list[tuple[int, list[ExtractedVoter], Optional[str], Optional[str]]] = []
    try:
        for page_index in page_indices:
            page_number = page_index + 1
            try:
                page = doc.load_page(page_index)
                voters, ward = _voters_from_page(doc, page, page_number, None)
                row = (page_number, voters, ward, None)
            except Exception as exc:  # noqa: BLE001
                logger.exception("Failed processing page %s", page_number)
                row = (page_number, [], None, str(exc))
            out.append(row)
            if on_page:
                on_page(row)
    finally:
        doc.close()
    return out


def _forward_fill_wards(
    page_wards: dict[int, Optional[str]], voters: list[ExtractedVoter]
) -> None:
    last: Optional[str] = None
    for page in sorted(page_wards):
        if page_wards[page]:
            last = page_wards[page]
        elif last:
            page_wards[page] = last
    for v in voters:
        if not v.ward_number:
            v.ward_number = page_wards.get(v.page_number) or last


def _split_page_indices(total_pages: int, n_workers: int) -> list[list[int]]:
    n_workers = max(1, min(n_workers, total_pages))
    chunks: list[list[int]] = [[] for _ in range(n_workers)]
    for i in range(total_pages):
        chunks[i % n_workers].append(i)
    return [c for c in chunks if c]


def process_pdf(
    pdf_path: str,
    on_progress: Optional[ProgressCallback] = None,
    batch_size: int = 5,
    workers: Optional[int] = None,
) -> list[ExtractedVoter]:
    """
    Extract voters from all pages in parallel (default ~2–8 workers).
    Set IMPORT_PDF_WORKERS to override.
    """
    doc = open_pdf(pdf_path)
    total_pages = doc.page_count
    doc.close()

    _ = batch_size
    n_workers = _pdf_workers(workers)
    page_chunks = _split_page_indices(total_pages, n_workers)
    logger.info(
        "PDF extract start path=%s pages=%s workers=%s",
        pdf_path,
        total_pages,
        len(page_chunks),
    )

    if on_progress:
        on_progress(
            {
                "event": "page_done",
                "page": 0,
                "total_pages": total_pages,
                "voters_so_far": 0,
            }
        )

    page_results: dict[int, list[ExtractedVoter]] = {}
    page_wards: dict[int, Optional[str]] = {}
    done_pages = 0
    voters_so_far = 0
    progress_lock = threading.Lock()

    def _ingest_page(
        row: tuple[int, list[ExtractedVoter], Optional[str], Optional[str]],
    ) -> None:
        nonlocal done_pages, voters_so_far
        page_number, page_voters, ward, error = row
        with progress_lock:
            page_results[page_number] = page_voters
            page_wards[page_number] = ward
            done_pages += 1
            voters_so_far += len(page_voters)
            snapshot_done = done_pages
            snapshot_voters = voters_so_far

        if error and on_progress:
            on_progress(
                {
                    "event": "page_error",
                    "page": page_number,
                    "error": error,
                    "total_pages": total_pages,
                }
            )
        if on_progress:
            on_progress(
                {
                    "event": "page_done",
                    "page": snapshot_done,
                    "total_pages": total_pages,
                    "voters_so_far": snapshot_voters,
                    "last_page": page_number,
                }
            )

    with ThreadPoolExecutor(
        max_workers=len(page_chunks), thread_name_prefix="pdf-page"
    ) as pool:
        futures = [
            pool.submit(_process_page_range, pdf_path, chunk, _ingest_page)
            for chunk in page_chunks
        ]
        for fut in as_completed(futures):
            fut.result()

    voters: list[ExtractedVoter] = []
    for page_number in range(1, total_pages + 1):
        voters.extend(page_results.get(page_number, []))

    _forward_fill_wards(page_wards, voters)
    logger.info(
        "PDF extract done pages=%s voters=%s workers=%s",
        total_pages,
        len(voters),
        len(page_chunks),
    )
    return voters


def extracted_to_dict(v: ExtractedVoter) -> dict[str, Any]:
    d = asdict(v)
    d.pop("photo_bytes", None)
    d["has_photo"] = v.photo_bytes is not None
    return d
