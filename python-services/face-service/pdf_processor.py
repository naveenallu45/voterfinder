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


def _text_chunk_anchor(page: fitz.Page, chunk: str, fallback_index: int) -> tuple[float, float]:
    """Locate a text chunk on the page (prefer EPIC id) for photo pairing."""
    epic = EPIC_RE.search(chunk) or EPIC_RE_LOOSE.search(chunk)
    if epic:
        try:
            hits = page.search_for(epic.group(1))
            if hits:
                r = hits[0]
                return float(r.y0), float(r.x0)
        except Exception:  # noqa: BLE001
            pass
    # Try first non-empty line
    for line in chunk.splitlines():
        line = line.strip()
        if len(line) >= 4:
            try:
                hits = page.search_for(line[:40])
                if hits:
                    r = hits[0]
                    return float(r.y0), float(r.x0)
            except Exception:  # noqa: BLE001
                break
    # Stable fallback so order still roughly follows chunk index
    return float(fallback_index * 1000), 0.0


def _pair_photos_to_chunks(
    page: fitz.Page,
    chunks: list[str],
    images: list[dict[str, Any]],
) -> list[Optional[bytes]]:
    """
    Assign each voter text chunk its own card photo.

    Electoral-roll cards put the portrait to the RIGHT of the EPIC/text block
    on the same row. Never greedy-fill empty slots from leftover photos — that
    steals a neighbor's face when one image was filtered out.
    """
    if not chunks:
        return []
    if not images:
        return [None] * len(chunks)

    anchors = [_text_chunk_anchor(page, chunk, i) for i, chunk in enumerate(chunks)]
    # Sort chunk indices by reading order
    order = sorted(range(len(chunks)), key=lambda i: (round(anchors[i][0] / 20.0), anchors[i][1]))

    unused = list(range(len(images)))
    assigned: list[Optional[bytes]] = [None] * len(chunks)
    page_h = float(page.rect.height or 1)
    page_w = float(page.rect.width or 1)
    # Same-row tolerance ~ one card height on a typical 3×N roll
    max_row_delta = page_h * 0.12
    max_dist = page_h * 0.22

    for ci in order:
        ay, ax = anchors[ci]
        if not unused:
            break
        best_j = None
        best_score = None
        for j in unused:
            img = images[j]
            dy = abs(img["cy"] - ay)
            dx = img["cx"] - ax
            # Prefer photos to the right of the text (card layout)
            right_bonus = 0.0 if dx >= -page_w * 0.02 else page_w * 0.15
            # Softly prefer same-row matches
            row_penalty = 0.0 if dy <= max_row_delta else (dy - max_row_delta) * 4.0
            score = dy * 3.0 + abs(dx) + right_bonus + row_penalty
            if best_score is None or score < best_score:
                best_score = score
                best_j = j
        if best_j is None or best_score is None:
            continue
        img = images[best_j]
        dy = abs(img["cy"] - ay)
        # Reject cross-row / far pairings — leave photo unset rather than steal
        if dy > max_row_delta * 1.8 or best_score > max_dist:
            continue
        assigned[ci] = img["data"]
        unused.remove(best_j)

    # Do NOT assign leftover photos to empty chunks — that caused wrong-neighbor faces.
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
    r"(?:Sl\.?\s*No\.?|Serial|క్రమ\s*సంఖ్య|గ్రా\.?\s*పం\.?\s*ఓ\.?\s*జా\.?\s*వ\.?\s*సం\.?)"
    r"\s*[:\-–]?\s*([0-9]{1,5})",
    re.IGNORECASE,
)
NAME_RE = re.compile(
    r"(?:Elector'?s?\s*Name|ఓటరు\s*పేరు|Name|పేరు)\s*[:\-–]?\s*(.+)",
    re.IGNORECASE,
)
RELATIVE_RE = re.compile(
    r"(?:Father'?s?\s*Name|Mother'?s?\s*Name|Husband'?s?\s*Name|Other'?s?\s*Name|"
    r"తండ్రి+|తల్లి|భర్త)\s*(?:పేరు|Name)?\s*[:\-–]?\s*(.+)",
    re.IGNORECASE,
)
GENDER_RE = re.compile(
    r"(?:Gender|Sex|లింగం|లింగము)\s*[:\-–]?\s*"
    r"(Male|Female|M|F|పు|స్త్రీ|స్\s*త్రీ|మహిళ)",
    re.IGNORECASE,
)


def parse_voter_fields(text: str, page_number: int, ward_hint: Optional[str] = None) -> dict[str, Any]:
    fields: dict[str, Any] = {"page_number": page_number, "raw_text_snippet": text[:2000]}

    epic = EPIC_RE.search(text) or EPIC_RE_LOOSE.search(text)
    if epic:
        fields["voter_id"] = epic.group(1).upper()

    m = AGE_RE.search(text)
    if m:
        age = int(m.group(1))
        if 18 <= age <= 120:
            fields["age"] = age

    m = GENDER_RE.search(text)
    if m:
        g = re.sub(r"\s+", "", m.group(1).lower())
        if g in ("m", "male", "పు"):
            fields["gender"] = "Male"
        elif g in ("f", "female", "స్త్రీ", "మహిళ"):
            fields["gender"] = "Female"
        else:
            fields["gender"] = m.group(1).strip()

    m = HOUSE_RE.search(text)
    if m:
        fields["house_number"] = m.group(1).strip()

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

    m = NAME_RE.search(text)
    if m:
        name = m.group(1).strip().split("\n")[0].strip()
        if 1 < len(name) < 120:
            fields["name"] = name

    m = RELATIVE_RE.search(text)
    if m:
        rel = m.group(1).strip().split("\n")[0].strip()
        if 1 < len(rel) < 120:
            fields["relative_name"] = rel
            low = m.group(0).lower()
            if "father" in low or "తండ్రి" in low:
                fields["relation_type"] = "Father"
            elif "mother" in low or "తల్లి" in low:
                fields["relation_type"] = "Mother"
            elif "husband" in low or "భర్త" in low:
                fields["relation_type"] = "Husband"
            else:
                fields["relation_type"] = "Other"

    return fields


def split_page_into_record_texts(text: str) -> list[str]:
    """
    Heuristic split of a page into voter record text blocks.
    Tunable: EPIC IDs often delimit records.
    """
    if not text.strip():
        return []

    # Split before each EPIC-like ID occurrence
    parts = re.split(r"(?=(?:^|\n).{0,40}\b[A-Z]{3}[0-9]{7}\b)", text)
    chunks = [p.strip() for p in parts if p and p.strip()]
    if len(chunks) <= 1:
        # Fallback: split by blank lines
        chunks = [c.strip() for c in re.split(r"\n\s*\n", text) if c.strip()]
    return chunks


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
    text = text_info["text"]
    page_ward = detect_ward_from_text(text) or ward_hint
    images = extract_embedded_images(doc, page)
    chunks = split_page_into_record_texts(text)
    voters: list[ExtractedVoter] = []

    if not chunks and images:
        for i, img in enumerate(images):
            voters.append(
                ExtractedVoter(
                    page_number=page_number,
                    ward_number=page_ward,
                    photo_bytes=img["data"],
                    raw_text="",
                    raw_data={"note": "photo_only_stub", "image_index": i},
                )
            )
        return voters, page_ward

    photos = _pair_photos_to_chunks(page, chunks, images)

    for i, chunk in enumerate(chunks):
        fields = parse_voter_fields(chunk, page_number, page_ward)
        photo = photos[i] if i < len(photos) else None
        if not any(
            [
                fields.get("voter_id"),
                fields.get("name"),
                fields.get("house_number"),
                photo,
            ]
        ):
            continue
        voters.append(
            ExtractedVoter(
                name=fields.get("name"),
                voter_id=fields.get("voter_id"),
                relative_name=fields.get("relative_name"),
                relation_type=fields.get("relation_type"),
                house_number=fields.get("house_number"),
                age=fields.get("age"),
                gender=fields.get("gender"),
                ward_number=fields.get("ward_number") or page_ward,
                part_number=fields.get("part_number"),
                serial_number=fields.get("serial_number"),
                address=fields.get("address"),
                assembly_constituency=fields.get("assembly_constituency"),
                page_number=page_number,
                photo_bytes=photo,
                raw_text=chunk[:4000],
                raw_data={
                    "fields": fields,
                    "used_ocr": text_info.get("used_ocr"),
                },
            )
        )

    # Do not create photo-only stub voters from leftover images — that used to
    # cascade into neighbor-face mismatches when slots were greedily filled.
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
