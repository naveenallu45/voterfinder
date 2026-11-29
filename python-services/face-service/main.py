"""
Face / PDF / OCR processing service.

Local: bind 127.0.0.1:8001
Production: deploy with Docker (Railway/Render/Fly) — not Vercel
(Vercel Python limit is 500MB; this stack is multi-GB).
"""

from __future__ import annotations

import logging
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import face_engine
import ocr_engine
from embedding_backfill import get_status as backfill_status
from embedding_backfill import start_backfill_async
from import_pipeline import start_import_async
from pdf_processor import pdf_available

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("face-service")

MAX_IMAGE_MB = int(os.environ.get("MAX_IMAGE_SIZE_MB", "10"))

# Do not block uvicorn startup on InsightFace load — Fly health checks need /health ASAP.
_warmup_state: dict[str, Any] = {"ready": False, "error": None, "result": None}


def _run_warmup() -> None:
    logger.info(
        "Warming up face stack model=%s detector=%s pack=%s",
        face_engine.FACE_MODEL,
        face_engine.DETECTOR_BACKEND,
        face_engine.INSIGHTFACE_PACK,
    )
    try:
        result = face_engine.warmup()
        _warmup_state["result"] = result
        _warmup_state["ready"] = bool(result.get("ready"))
        logger.info("Warmup result: %s", result)
    except Exception as exc:  # noqa: BLE001
        _warmup_state["error"] = str(exc)
        logger.warning("Face warmup skipped/failed: %s", exc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    threading.Thread(target=_run_warmup, name="face-warmup", daemon=True).start()
    yield


app = FastAPI(title="VoterFinder Face Service", lifespan=lifespan)

_cors = [
    o.strip()
    for o in os.environ.get(
        "CORS_ORIGINS",
        "http://127.0.0.1:3000,http://localhost:3000,https://voterfinder-f2in.vercel.app",
    ).split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CompareRequest(BaseModel):
    embedding_a: list[float] = Field(..., min_length=64)
    embedding_b: list[float] = Field(..., min_length=64)


class NeonStorageConfig(BaseModel):
    bucket: Optional[str] = "voterfinderimages"
    endpoint: Optional[str] = None
    region: Optional[str] = None
    access_key_id: Optional[str] = None
    secret_access_key: Optional[str] = None


class ImportStartRequest(BaseModel):
    job_id: str
    database_url: str
    # Local absolute path (dev) OR leave empty when using storage_key (production)
    pdf_path: Optional[str] = None
    # Neon Object Storage key, e.g. pdfs/original/....pdf — preferred for remote deploy
    storage_key: Optional[str] = None
    storage_path: str = "./storage"
    face_model: Optional[str] = None
    face_detector: Optional[str] = None
    ocr_languages: Optional[str] = None
    neon_storage: Optional[NeonStorageConfig] = None
    # Production default: embed during import. Set true only for fast text-only imports.
    skip_face_embeddings: bool = False


class EmbeddingBackfillRequest(BaseModel):
    database_url: Optional[str] = None
    storage_path: Optional[str] = None
    neon_storage: Optional[NeonStorageConfig] = None
    batch_size: int = 50
    limit: Optional[int] = None
    force_reindex: bool = False


def _load_project_env() -> dict[str, str]:
    """Read repo-root .env without printing secrets."""
    env_path = Path(__file__).resolve().parents[2] / ".env"
    out: dict[str, str] = {}
    if not env_path.is_file():
        return out
    for line in env_path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        out[key.strip()] = val.strip().strip('"').strip("'")
    return out


def _sanitize_db_url(url: str) -> str:
    parsed = urlparse(url)
    drop = {"pgbouncer", "schema", "pool_timeout", "connection_limit"}
    query = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=True)
        if k.lower() not in drop
    ]
    return urlunparse(parsed._replace(query=urlencode(query)))


@app.get("/health")
def health() -> dict[str, Any]:
    insight = face_engine.insightface_available()
    ready = _warmup_state["ready"] or insight
    return {
        # Always return 200 so Fly/proxy health checks pass while models load.
        "status": "ok" if ready else "starting",
        "warmup_ready": ready,
        "warmup_error": _warmup_state.get("error"),
        "model": face_engine.FACE_MODEL,
        "detector": face_engine.DETECTOR_BACKEND,
        "backend": face_engine.active_backend(),
        "insightface_pack": face_engine.INSIGHTFACE_PACK,
        "insightface_available": insight,
        "embedding_dim": face_engine.EMBEDDING_DIM,
        "min_face_confidence": face_engine.MIN_FACE_CONFIDENCE,
        "min_face_size": face_engine.MIN_FACE_SIZE,
        "face_size": face_engine.FACE_SIZE,
        "deepface_available": face_engine.deepface_available(),
        "ocr_available": ocr_engine.ocr_available(),
        "pdf_available": pdf_available(),
        "tesseract": ocr_engine.tesseract_available(),
        "paddleocr": ocr_engine.paddle_available(),
        "image_storage": {
            "display": "jpeg_q98_max1600",
            "thumbnail": "jpeg_q90_160x200",
            "face_crop": "png_lossless_112",
        },
    }


async def _read_image(file: UploadFile) -> bytes:
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty file")
    if len(data) > MAX_IMAGE_MB * 1024 * 1024:
        raise HTTPException(status_code=400, detail=f"Image exceeds {MAX_IMAGE_MB} MB")
    return data


@app.post("/detect")
async def detect(file: UploadFile = File(...)) -> dict[str, Any]:
    data = await _read_image(file)
    try:
        img = face_engine.decode_image(data)
        faces = face_engine.detect_faces(img)
        return {"face_count": len(faces), "faces": faces}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("detect failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/embed")
async def embed(file: UploadFile = File(...)) -> dict[str, Any]:
    data = await _read_image(file)
    try:
        img = face_engine.decode_image(data)
        # Live photos: try original + mirror; pick better single-face embed
        result = face_engine.generate_embedding_best(img)
        # face_112 is a numpy array for internal storage — never JSON-serialize it
        return {k: v for k, v in result.items() if k != "face_112"}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("embed failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/compare")
def compare(body: CompareRequest) -> dict[str, float]:
    try:
        return face_engine.compare_embeddings(body.embedding_a, body.embedding_b)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _resolve_pdf_path(body: ImportStartRequest) -> str:
    """
    Prefer Neon storage_key (works across Vercel ↔ Railway).
    Fall back to local pdf_path for local-only imports.
    """
    if body.storage_key:
        from object_storage import configure as configure_object_storage
        from object_storage import get_bytes as object_get_bytes
        from object_storage import is_configured as object_storage_configured

        if body.neon_storage:
            configure_object_storage(body.neon_storage.model_dump())
        else:
            configure_object_storage({})
        if not object_storage_configured():
            raise HTTPException(
                status_code=400,
                detail="storage_key provided but Neon Object Storage is not configured",
            )
        try:
            data = object_get_bytes(body.storage_key)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=400, detail=f"Failed to download PDF from storage: {exc}"
            ) from exc
        tmp_dir = Path("/tmp/voterfinder-imports")
        tmp_dir.mkdir(parents=True, exist_ok=True)
        name = Path(body.storage_key).name or f"{body.job_id}.pdf"
        local = tmp_dir / f"{body.job_id}-{name}"
        local.write_bytes(data)
        logger.info("Downloaded storage_key=%s -> %s (%s bytes)", body.storage_key, local, len(data))
        return str(local)

    if body.pdf_path and os.path.isfile(body.pdf_path):
        return body.pdf_path

    raise HTTPException(
        status_code=400,
        detail="Provide storage_key (production) or an existing pdf_path (local)",
    )


@app.post("/import/start")
def import_start(body: ImportStartRequest) -> dict[str, Any]:
    if not body.database_url:
        raise HTTPException(status_code=400, detail="database_url required")

    pdf_path = _resolve_pdf_path(body)

    if body.ocr_languages:
        os.environ["OCR_LANGUAGES"] = body.ocr_languages
    if body.face_model:
        os.environ["FACE_MODEL"] = body.face_model
        face_engine.FACE_MODEL = body.face_model
    if body.face_detector:
        os.environ["FACE_DETECTOR"] = body.face_detector
        face_engine.DETECTOR_BACKEND = body.face_detector

    start_import_async(
        job_id=body.job_id,
        pdf_path=pdf_path,
        database_url=body.database_url,
        storage_path=body.storage_path,
        neon_storage=body.neon_storage.model_dump() if body.neon_storage else None,
        skip_face_embeddings=body.skip_face_embeddings,
    )
    return {
        "status": "started",
        "job_id": body.job_id,
        "skip_face_embeddings": body.skip_face_embeddings,
        "pdf_source": "storage_key" if body.storage_key else "pdf_path",
    }


@app.get("/embeddings/status")
def embeddings_status() -> dict[str, Any]:
    return backfill_status()


@app.post("/embeddings/backfill")
def embeddings_backfill(body: EmbeddingBackfillRequest) -> dict[str, Any]:
    env = _load_project_env()
    database_url = body.database_url or env.get("DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not database_url:
        raise HTTPException(status_code=400, detail="database_url required")
    database_url = _sanitize_db_url(database_url)
    storage_path = (
        body.storage_path
        or env.get("APP_STORAGE_PATH")
        or str(Path(__file__).resolve().parents[2] / "storage")
    )
    neon = body.neon_storage.model_dump() if body.neon_storage else {
        "bucket": env.get("NEON_STORAGE_BUCKET"),
        "endpoint": env.get("AWS_ENDPOINT_URL_S3"),
        "region": env.get("AWS_REGION"),
        "access_key_id": env.get("AWS_ACCESS_KEY_ID"),
        "secret_access_key": env.get("AWS_SECRET_ACCESS_KEY"),
    }
    started = start_backfill_async(
        database_url=database_url,
        storage_path=storage_path,
        neon_storage=neon,
        batch_size=body.batch_size,
        limit=body.limit,
        force_reindex=body.force_reindex,
    )
    if not started:
        return {"status": "already_running", **backfill_status()}
    return {"status": "started", **backfill_status()}
