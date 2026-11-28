"""High-quality image validation, resize, and encode helpers."""

from __future__ import annotations

import io
from typing import Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps


def validate_and_decode(data: bytes) -> np.ndarray:
    if not data or len(data) < 24:
        raise ValueError("Image too small or empty")
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        pil = Image.open(io.BytesIO(data))
        pil = ImageOps.exif_transpose(pil)
        pil = pil.convert("RGB")
        img = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
    h, w = img.shape[:2]
    if min(h, w) < 32:
        raise ValueError("Image dimensions too small")
    if max(h, w) > 10000:
        raise ValueError("Image dimensions too large")
    return img


def correct_rotation(image_bgr: np.ndarray) -> np.ndarray:
    return image_bgr


def resize_max(image_bgr: np.ndarray, max_side: int = 1600) -> np.ndarray:
    """Downscale only when larger than max_side — Lanczos via Pillow for quality."""
    h, w = image_bgr.shape[:2]
    longest = max(h, w)
    if longest <= max_side:
        return image_bgr
    scale = max_side / float(longest)
    nw, nh = max(1, int(w * scale)), max(1, int(h * scale))
    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    pil = Image.fromarray(rgb).resize((nw, nh), Image.Resampling.LANCZOS)
    return cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)


def encode_jpeg(image_bgr: np.ndarray, quality: int = 97) -> bytes:
    """High-quality JPEG (production display photos)."""
    quality = int(max(60, min(100, quality)))
    ok, buf = cv2.imencode(
        ".jpg",
        image_bgr,
        [
            int(cv2.IMWRITE_JPEG_QUALITY), quality,
            int(cv2.IMWRITE_JPEG_OPTIMIZE), 1,
        ],
    )
    if not ok:
        raise ValueError("Failed to encode JPEG")
    return buf.tobytes()


def encode_png(image_bgr: np.ndarray) -> bytes:
    """Lossless PNG — preferred for 112×112 face crops (no recompression artifacts)."""
    ok, buf = cv2.imencode(".png", image_bgr, [int(cv2.IMWRITE_PNG_COMPRESSION), 3])
    if not ok:
        raise ValueError("Failed to encode PNG")
    return buf.tobytes()


def make_thumbnail(image_bgr: np.ndarray, size: Tuple[int, int] = (160, 200)) -> bytes:
    h, w = image_bgr.shape[:2]
    target_w, target_h = size
    scale = max(target_w / w, target_h / h)
    nw, nh = max(1, int(w * scale)), max(1, int(h * scale))
    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    pil = Image.fromarray(rgb).resize((nw, nh), Image.Resampling.LANCZOS)
    resized = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
    x0 = max(0, (nw - target_w) // 2)
    y0 = max(0, (nh - target_h) // 2)
    crop = resized[y0 : y0 + target_h, x0 : x0 + target_w]
    return encode_jpeg(crop, quality=90)
