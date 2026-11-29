"""
Production face pipeline.

Primary: InsightFace buffalo_l (RetinaFace detect + ArcFace embed) — ONNX.
Fallback: DeepFace RetinaFace + ArcFace (TensorFlow).

Both paths produce L2-normalized 512-d vectors and a 112×112 aligned face crop.
"""

from __future__ import annotations

import io
import logging
import os
from pathlib import Path
from typing import Any, Optional

import cv2
import numpy as np
from PIL import Image

logger = logging.getLogger("face_engine")

FACE_SIZE = 112


def _env(name: str, default: str) -> str:
    val = os.environ.get(name)
    if val:
        return val
    try:
        env_path = Path(__file__).resolve().parents[2] / ".env"
        if env_path.is_file():
            for line in env_path.read_text().splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                if k.strip() == name:
                    return v.strip().strip('"').strip("'") or default
    except Exception:  # noqa: BLE001
        pass
    return default


FACE_MODEL = _env("FACE_MODEL", "ArcFace")
DETECTOR_BACKEND = _env("FACE_DETECTOR", "insightface")  # insightface | retinaface
MIN_FACE_CONFIDENCE = float(_env("FACE_MIN_CONFIDENCE", "0.35"))
MIN_FACE_SIZE = int(_env("FACE_MIN_SIZE", "32"))
EMBEDDING_DIM = 512
INSIGHTFACE_PACK = _env("INSIGHTFACE_PACK", "buffalo_l")

_model_ready = False
_deepface = None
_insight_app = None
_backend_in_use = "none"


def _import_deepface():
    global _deepface
    if _deepface is None:
        from deepface import DeepFace  # type: ignore

        _deepface = DeepFace
    return _deepface


def _get_insight_app():
    """Lazy-load InsightFace FaceAnalysis (buffalo_l)."""
    global _insight_app
    if _insight_app is not None:
        return _insight_app
    from insightface.app import FaceAnalysis  # type: ignore

    providers = ["CPUExecutionProvider"]
    try:
        import onnxruntime as ort

        if "CoreMLExecutionProvider" in ort.get_available_providers():
            providers = ["CoreMLExecutionProvider", "CPUExecutionProvider"]
        elif "CUDAExecutionProvider" in ort.get_available_providers():
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    except Exception:  # noqa: BLE001
        pass

    app = FaceAnalysis(name=INSIGHTFACE_PACK, providers=providers)
    # det_size: larger = better on small electoral-roll faces
    app.prepare(ctx_id=0, det_size=(640, 640))
    _insight_app = app
    logger.info("InsightFace ready pack=%s providers=%s", INSIGHTFACE_PACK, providers)
    return _insight_app


def insightface_available() -> bool:
    try:
        import insightface  # noqa: F401

        return True
    except Exception:  # noqa: BLE001
        return False


def l2_normalize(embedding: list[float] | np.ndarray) -> list[float]:
    vec = np.asarray(embedding, dtype=np.float64)
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-12:
        return [float(x) for x in vec]
    return [float(x) for x in (vec / norm)]


def preprocess_for_face(image_bgr: np.ndarray, min_long_side: int = 800) -> np.ndarray:
    """
    Upscale tiny electoral-roll crops for RetinaFace.
    No CLAHE / histogram tricks — ArcFace was trained on natural images.
    """
    img = image_bgr
    h, w = img.shape[:2]
    longest = max(h, w)
    target = max(160, int(min_long_side))
    if longest < target:
        scale = target / float(longest)
        img = cv2.resize(
            img,
            (max(1, int(w * scale)), max(1, int(h * scale))),
            interpolation=cv2.INTER_CUBIC,
        )
    return img


def decode_image(data: bytes) -> np.ndarray:
    if not data:
        raise ValueError("Empty image")
    # Prefer Pillow so EXIF orientation (phone photos) is corrected
    try:
        from PIL import ImageOps

        pil = Image.open(io.BytesIO(data))
        pil = ImageOps.exif_transpose(pil)
        pil = pil.convert("RGB")
        img = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
    except Exception:  # noqa: BLE001
        arr = np.frombuffer(data, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise ValueError("Unable to decode image")
    h, w = img.shape[:2]
    if w < 40 or h < 40:
        raise ValueError("Image dimensions too small")
    if w > 8000 or h > 8000:
        raise ValueError("Image dimensions too large")
    return img


def _crop_aligned_112_from_bbox(image_bgr: np.ndarray, bbox: np.ndarray, pad: float = 0.25) -> np.ndarray:
    h, w = image_bgr.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in bbox[:4]]
    bw, bh = x2 - x1, y2 - y1
    cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
    side = max(bw, bh) * (1.0 + pad)
    nx1 = int(max(0, cx - side / 2))
    ny1 = int(max(0, cy - side / 2))
    nx2 = int(min(w, cx + side / 2))
    ny2 = int(min(h, cy + side / 2))
    crop = image_bgr[ny1:ny2, nx1:nx2]
    if crop.size == 0:
        crop = image_bgr
    return cv2.resize(crop, (FACE_SIZE, FACE_SIZE), interpolation=cv2.INTER_AREA)


def _insight_faces_on(img: np.ndarray, min_confidence: float) -> list[dict[str, Any]]:
    app = _get_insight_app()
    faces = app.get(img) or []
    out: list[dict[str, Any]] = []
    for face in faces:
        score = float(getattr(face, "det_score", 0) or 0)
        bbox = getattr(face, "bbox", None)
        if bbox is None:
            continue
        x1, y1, x2, y2 = [int(v) for v in bbox[:4]]
        w, h = max(0, x2 - x1), max(0, y2 - y1)
        if w < MIN_FACE_SIZE or h < MIN_FACE_SIZE:
            continue
        if score < min_confidence:
            continue
        emb = getattr(face, "normed_embedding", None)
        if emb is None:
            emb = getattr(face, "embedding", None)
        if emb is None:
            continue
        # Landmark-aligned 112 crop (same geometry ArcFace uses internally)
        face_112 = None
        kps = getattr(face, "kps", None)
        if kps is not None:
            try:
                from insightface.utils import face_align  # type: ignore

                aligned = face_align.norm_crop(img, landmark=kps, image_size=FACE_SIZE)
                if aligned is not None and isinstance(aligned, np.ndarray) and aligned.size > 0:
                    face_112 = aligned
            except Exception:  # noqa: BLE001
                face_112 = None
        if face_112 is None:
            face_112 = _crop_aligned_112_from_bbox(img, bbox)

        out.append(
            {
                "x": x1,
                "y": y1,
                "w": w,
                "h": h,
                "confidence": score,
                "area": w * h,
                "face_112": face_112,
                "embedding": l2_normalize(emb),
            }
        )
    out.sort(key=lambda f: f["area"], reverse=True)
    return out


def _insight_faces(image_bgr: np.ndarray) -> list[dict[str, Any]]:
    """
    Accuracy path for tiny roll portraits: try larger upscales, then a slightly
    softer detector floor, before giving up (false miss < false match).
    """
    for min_long in (800, 1120, 1600):
        img = preprocess_for_face(image_bgr, min_long_side=min_long)
        found = _insight_faces_on(img, MIN_FACE_CONFIDENCE)
        if found:
            return found
    # Last chance: softer confidence on the largest upscale
    soft = max(0.20, MIN_FACE_CONFIDENCE - 0.12)
    img = preprocess_for_face(image_bgr, min_long_side=1600)
    return _insight_faces_on(img, soft)


def _face_float_to_bgr(face_rgb: np.ndarray) -> np.ndarray:
    arr = np.asarray(face_rgb)
    if arr.dtype != np.uint8:
        arr = np.clip(arr * 255.0, 0, 255).astype(np.uint8)
    if arr.ndim == 2:
        arr = cv2.cvtColor(arr, cv2.COLOR_GRAY2BGR)
    elif arr.shape[-1] == 4:
        arr = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
    elif arr.shape[-1] == 3:
        arr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
    return arr


def _deepface_faces(image_bgr: np.ndarray) -> list[dict[str, Any]]:
    DeepFace = _import_deepface()
    img = preprocess_for_face(image_bgr)
    detector = "retinaface" if DETECTOR_BACKEND == "insightface" else DETECTOR_BACKEND
    try:
        faces = DeepFace.extract_faces(
            img_path=img,
            detector_backend=detector,
            enforce_detection=False,
            align=True,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("DeepFace extract_faces failed: %s", exc)
        return []

    out: list[dict[str, Any]] = []
    for face in faces or []:
        conf = float(face.get("confidence") or 0)
        area = face.get("facial_area") or {}
        w = int(area.get("w") or 0)
        h = int(area.get("h") or 0)
        if w < MIN_FACE_SIZE or h < MIN_FACE_SIZE:
            continue
        if conf > 0 and conf < MIN_FACE_CONFIDENCE:
            continue
        raw = face.get("face")
        if raw is None:
            continue
        face_112 = cv2.resize(
            _face_float_to_bgr(raw), (FACE_SIZE, FACE_SIZE), interpolation=cv2.INTER_AREA
        )
        # Embed with skip detector on aligned crop
        reps = DeepFace.represent(
            img_path=face_112,
            model_name=FACE_MODEL,
            detector_backend="skip",
            enforce_detection=False,
            align=False,
        )
        if not reps:
            continue
        out.append(
            {
                "x": int(area.get("x") or 0),
                "y": int(area.get("y") or 0),
                "w": w,
                "h": h,
                "confidence": conf,
                "area": w * h,
                "face_112": face_112,
                "embedding": l2_normalize([float(x) for x in reps[0]["embedding"]]),
            }
        )
    out.sort(key=lambda f: f["area"], reverse=True)
    return out


def _dominant_single_face(faces: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not faces:
        return None
    if len(faces) == 1:
        return faces[0]
    faces = sorted(faces, key=lambda f: f.get("area", f["w"] * f["h"]), reverse=True)
    a0 = faces[0].get("area") or (faces[0]["w"] * faces[0]["h"])
    a1 = faces[1].get("area") or (faces[1]["w"] * faces[1]["h"])
    if a0 >= max(a1 * 3.5, 1):
        return faces[0]
    return None


def warmup() -> dict[str, Any]:
    global _model_ready, _backend_in_use
    prefer = DETECTOR_BACKEND.lower()
    errors: list[str] = []

    if prefer in ("insightface", "buffalo_l", "auto") and insightface_available():
        try:
            _get_insight_app()
            # smoke get
            _insight_faces(np.zeros((160, 160, 3), dtype=np.uint8))
            _backend_in_use = "insightface"
            _model_ready = True
            return {
                "ready": True,
                "backend": "insightface",
                "model": "ArcFace",
                "detector": "insightface/buffalo_l",
                "pack": INSIGHTFACE_PACK,
                "embedding_dim": EMBEDDING_DIM,
                "face_size": FACE_SIZE,
                "min_face_confidence": MIN_FACE_CONFIDENCE,
                "min_face_size": MIN_FACE_SIZE,
            }
        except Exception as exc:  # noqa: BLE001
            errors.append(f"insightface: {exc}")
            logger.warning("InsightFace warmup failed, falling back: %s", exc)

    try:
        DeepFace = _import_deepface()
        DeepFace.represent(
            img_path=np.zeros((FACE_SIZE, FACE_SIZE, 3), dtype=np.uint8),
            model_name=FACE_MODEL,
            detector_backend="skip",
            enforce_detection=False,
            align=False,
        )
        _backend_in_use = "deepface"
        _model_ready = True
        return {
            "ready": True,
            "backend": "deepface",
            "model": FACE_MODEL,
            "detector": "retinaface",
            "embedding_dim": EMBEDDING_DIM,
            "face_size": FACE_SIZE,
            "min_face_confidence": MIN_FACE_CONFIDENCE,
            "min_face_size": MIN_FACE_SIZE,
            "fallback_errors": errors or None,
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("Face warmup failed")
        return {"ready": False, "error": str(exc), "prior": errors}


def deepface_available() -> bool:
    try:
        _import_deepface()
        return True
    except Exception:  # noqa: BLE001
        return False


def active_backend() -> str:
    return _backend_in_use


def detect_faces(image_bgr: np.ndarray) -> list[dict[str, Any]]:
    faces = _extract_faces(image_bgr)
    return [{k: v for k, v in f.items() if k not in ("face_112", "embedding")} for f in faces]


def _extract_faces(image_bgr: np.ndarray) -> list[dict[str, Any]]:
    global _backend_in_use
    if _backend_in_use == "insightface" or (
        _backend_in_use == "none" and insightface_available() and DETECTOR_BACKEND.lower() in (
            "insightface",
            "buffalo_l",
            "auto",
        )
    ):
        try:
            faces = _insight_faces(image_bgr)
            _backend_in_use = "insightface"
            return faces
        except Exception as exc:  # noqa: BLE001
            logger.warning("InsightFace detect failed, DeepFace fallback: %s", exc)

    faces = _deepface_faces(image_bgr)
    _backend_in_use = "deepface"
    return faces


def generate_embedding(image_bgr: np.ndarray) -> dict[str, Any]:
    """Detect → aligned 112 crop → L2-normalized ArcFace embedding."""
    faces = _extract_faces(image_bgr)
    chosen = _dominant_single_face(faces)
    backend = _backend_in_use

    if chosen is None:
        if not faces:
            return {
                "face_count": 0,
                "embedding": None,
                "face_112": None,
                "model": "ArcFace",
                "detector": backend,
                "embedding_dim": EMBEDDING_DIM,
                "error": "no_face",
            }
        return {
            "face_count": len(faces),
            "embedding": None,
            "face_112": None,
            "model": "ArcFace",
            "detector": backend,
            "embedding_dim": EMBEDDING_DIM,
            "error": "multiple_faces",
        }

    try:
        embedding = chosen.get("embedding")
        face_112 = chosen.get("face_112")
        if embedding is None and face_112 is not None and backend == "deepface":
            DeepFace = _import_deepface()
            reps = DeepFace.represent(
                img_path=face_112,
                model_name=FACE_MODEL,
                detector_backend="skip",
                enforce_detection=False,
                align=False,
            )
            embedding = l2_normalize([float(x) for x in reps[0]["embedding"]])

        if embedding is None or face_112 is None:
            return {
                "face_count": 1,
                "embedding": None,
                "face_112": None,
                "model": "ArcFace",
                "detector": backend,
                "embedding_dim": EMBEDDING_DIM,
                "error": "embed_failed",
            }

        return {
            "face_count": 1,
            "embedding": embedding,
            "face_112": face_112,
            "model": "ArcFace",
            "detector": backend,
            "embedding_dim": len(embedding),
            "faces": [
                {
                    "x": chosen["x"],
                    "y": chosen["y"],
                    "w": chosen["w"],
                    "h": chosen["h"],
                    "confidence": chosen["confidence"],
                }
            ],
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("generate_embedding failed")
        return {
            "face_count": 1,
            "embedding": None,
            "face_112": None,
            "model": "ArcFace",
            "embedding_dim": EMBEDDING_DIM,
            "error": str(exc),
        }


def compare_embeddings(a: list[float], b: list[float]) -> dict[str, float]:
    va = np.asarray(l2_normalize(a), dtype=np.float64)
    vb = np.asarray(l2_normalize(b), dtype=np.float64)
    if va.shape != vb.shape:
        raise ValueError("Embedding dimension mismatch")
    sim = float(np.dot(va, vb))
    sim = max(-1.0, min(1.0, sim))
    return {"similarity": sim, "distance": 1.0 - sim}


def generate_embedding_best(image_bgr: np.ndarray) -> dict[str, Any]:
    """
    Embed original + horizontal flip for live/selfie photos.
    Returns primary embedding plus optional embedding_flipped for dual search.
    """
    primary = generate_embedding(image_bgr)
    flipped = generate_embedding(cv2.flip(image_bgr, 1))

    out = dict(primary)
    out["mirrored"] = False
    out["embedding_flipped"] = None

    if flipped.get("embedding") is not None:
        out["embedding_flipped"] = flipped["embedding"]
        # If only the flipped view found a face, promote it
        if primary.get("embedding") is None:
            out = dict(flipped)
            out["mirrored"] = True
            out["embedding_flipped"] = None
        else:
            # Prefer higher detector confidence as the primary vector
            p_conf = float((primary.get("faces") or [{}])[0].get("confidence") or 0)
            f_conf = float((flipped.get("faces") or [{}])[0].get("confidence") or 0)
            if f_conf > p_conf + 0.05:
                out = dict(flipped)
                out["mirrored"] = True
                out["embedding_flipped"] = primary["embedding"]

    return out


def extract_face_crop(image_bgr: np.ndarray, box: dict[str, Any], pad: float = 0.2) -> np.ndarray:
    h, w = image_bgr.shape[:2]
    x, y, bw, bh = int(box["x"]), int(box["y"]), int(box["w"]), int(box["h"])
    px = int(bw * pad)
    py = int(bh * pad)
    x1 = max(0, x - px)
    y1 = max(0, y - py)
    x2 = min(w, x + bw + px)
    y2 = min(h, y + bh + py)
    if x2 <= x1 or y2 <= y1:
        return image_bgr
    return image_bgr[y1:y2, x1:x2].copy()
