"""
OCR engine with Tesseract (default) and optional PaddleOCR.

Languages: English + Telugu when language packs are installed.
"""

from __future__ import annotations

import logging
import os
import shutil
from typing import Any

import cv2
import numpy as np

logger = logging.getLogger("ocr_engine")

OCR_LANGUAGES = os.environ.get("OCR_LANGUAGES", "eng,tel")

_paddle = None
_paddle_ready = False


def tesseract_available() -> bool:
    return shutil.which("tesseract") is not None


def paddle_available() -> bool:
    try:
        import paddleocr  # noqa: F401

        return True
    except Exception:  # noqa: BLE001
        return False


def ocr_available() -> bool:
    return tesseract_available() or paddle_available()


def _lang_for_tesseract() -> str:
    # Map eng,tel -> eng+tel
    parts = [p.strip() for p in OCR_LANGUAGES.split(",") if p.strip()]
    if not parts:
        return "eng"
    return "+".join(parts)


def ocr_image(image_bgr: np.ndarray) -> dict[str, Any]:
    """Run OCR on a BGR image. Prefer PaddleOCR if available, else Tesseract."""
    if paddle_available():
        try:
            return _ocr_paddle(image_bgr)
        except Exception as exc:  # noqa: BLE001
            logger.warning("PaddleOCR failed, falling back to Tesseract: %s", exc)

    if tesseract_available():
        return _ocr_tesseract(image_bgr)

    return {"text": "", "engine": "none", "error": "No OCR engine available"}


def _ocr_tesseract(image_bgr: np.ndarray) -> dict[str, Any]:
    import pytesseract

    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    gray = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
    lang = _lang_for_tesseract()
    try:
        text = pytesseract.image_to_string(gray, lang=lang)
    except Exception:
        # Telugu pack may be missing
        text = pytesseract.image_to_string(rgb, lang="eng")
        lang = "eng"
    return {"text": text or "", "engine": "tesseract", "languages": lang}


def _ocr_paddle(image_bgr: np.ndarray) -> dict[str, Any]:
    global _paddle, _paddle_ready
    from paddleocr import PaddleOCR

    if _paddle is None:
        # use_angle_cls helps with rotated text
        _paddle = PaddleOCR(use_angle_cls=True, lang="en", show_log=False)
        _paddle_ready = True

    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    result = _paddle.ocr(rgb, cls=True)
    lines: list[str] = []
    if result:
        for page in result:
            if not page:
                continue
            for item in page:
                if item and len(item) >= 2 and item[1]:
                    lines.append(str(item[1][0]))
    return {"text": "\n".join(lines), "engine": "paddleocr", "languages": "en"}
