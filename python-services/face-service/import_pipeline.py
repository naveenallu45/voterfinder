"""
Background PDF import pipeline.

Updates ImportJob progress in PostgreSQL, saves voter records and photos,
generates ArcFace embeddings via face_engine.

Designed for Neon: never hold a pooled connection idle across PDF work.
Uses a direct (non-pooler) host when possible and reconnects on drop.
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from db import ReconnectingConnection
from face_engine import generate_embedding
from image_processing import (
    encode_jpeg,
    encode_png,
    make_thumbnail,
    resize_max,
    validate_and_decode,
)
from object_storage import configure as configure_object_storage
from object_storage import is_configured as object_storage_configured
from object_storage import put_bytes as object_put_bytes
from pdf_processor import process_pdf
from transliterate import to_english_name

logger = logging.getLogger("import_pipeline")

_running_jobs: set[str] = set()
_lock = threading.Lock()
_thread_local = threading.local()
# One PDF import at a time — parallel imports race on the same EPICs and scramble photos.
_active_import_job: Optional[str] = None


def _sanitize_db_str(value: Optional[str], max_len: int = 500) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.replace("\x00", "").replace("\ufeff", "").strip()
    if not cleaned:
        return None
    return cleaned[:max_len]


def _import_workers(kind: str, default: int) -> int:
    env = os.getenv(f"IMPORT_{kind}_WORKERS", "").strip()
    if env.isdigit():
        return max(1, min(16, int(env)))
    return max(1, min(16, default))


def _thread_db(database_url: str) -> ReconnectingConnection:
    db = getattr(_thread_local, "db", None)
    if db is None or getattr(db, "database_url", None) is None:
        db = ReconnectingConnection(database_url)
        _thread_local.db = db
    return db


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _cuid_like() -> str:
    return "c" + secrets.token_hex(12)


def _update_job(conn, job_id: str, fields: dict[str, Any]) -> None:
    if not fields:
        return
    cols = []
    vals = []
    for k, v in fields.items():
        cols.append(f'"{k}" = %s')
        vals.append(v)
    cols.append('"updatedAt" = %s')
    vals.append(_utcnow())
    vals.append(job_id)
    sql = f'UPDATE import_jobs SET {", ".join(cols)} WHERE id = %s'
    with conn.cursor() as cur:
        cur.execute(sql, vals)
    conn.commit()


def _add_error(
    conn,
    job_id: str,
    message: str,
    page: Optional[int] = None,
    record_ref: Optional[str] = None,
    raw: Optional[dict] = None,
) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO import_errors
              (id, "importJobId", "pageNumber", "recordReference", "errorMessage", "rawData", "createdAt")
            VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s)
            """,
            (
                _cuid_like(),
                job_id,
                page,
                record_ref,
                message[:2000],
                json.dumps(raw or {}),
                _utcnow(),
            ),
        )
    conn.commit()


def _ensure_ward(conn, ward_number: Optional[str]) -> Optional[str]:
    if not ward_number:
        return None
    ward_number = str(ward_number).strip()
    if not ward_number:
        return None
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO "Ward" (id, "wardNumber", "wardName", "createdAt", "updatedAt")
            VALUES (%s, %s, NULL, %s, %s)
            ON CONFLICT ("wardNumber") DO NOTHING
            """,
            (_cuid_like(), ward_number, _utcnow(), _utcnow()),
        )
    conn.commit()
    return ward_number


def _normalize_name(name: Optional[str]) -> Optional[str]:
    if not name:
        return None
    return " ".join(name.split()).strip().lower()


def _put_image(storage_path: str, key: str, data: bytes, content_type: str = "image/jpeg") -> str:
    if object_storage_configured():
        object_put_bytes(key, data, content_type)
        return key
    root = Path(storage_path).resolve()
    path = root / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return key


def _process_and_store_photo(
    storage_path: str,
    photo_bytes: bytes,
    *,
    skip_face_embeddings: bool,
) -> dict[str, Any]:
    """
    Production image layout (quality-first):
      voters/images/{id}.jpg      — display photo (≤1600px, JPEG q=98)
      voters/thumbnails/{id}.jpg  — UI thumbnail
      voters/faces/{id}.png       — lossless aligned 112×112 face crop
    Embedding is computed from the same 112 face crop used for storage.
    """
    img = validate_and_decode(photo_bytes)
    display = resize_max(img, 1600)
    jpeg = encode_jpeg(display, quality=98)
    thumb = make_thumbnail(display)

    stem = f"{int(time.time() * 1000)}-{secrets.token_hex(8)}"
    img_key = f"voters/images/{stem}.jpg"
    thumb_key = f"voters/thumbnails/{stem}.jpg"
    face_key = f"voters/faces/{stem}.png"

    _put_image(storage_path, img_key, jpeg, "image/jpeg")
    _put_image(storage_path, thumb_key, thumb, "image/jpeg")

    out: dict[str, Any] = {
        "image_path": img_key,
        "thumbnail_path": thumb_key,
        "face_image_path": None,
        "face_status": "PENDING",
        "face_error": None,
        "embedding": None,
    }

    if skip_face_embeddings:
        return out

    try:
        # Embed from full decoded frame (not recompressed JPEG) for max accuracy.
        result = generate_embedding(img)
        fc = result.get("face_count", 0)
        if fc == 1 and result.get("embedding") is not None and result.get("face_112") is not None:
            face_png = encode_png(result["face_112"])
            _put_image(storage_path, face_key, face_png, "image/png")
            out["face_image_path"] = face_key
            out["embedding"] = result["embedding"]
            out["face_status"] = "EMBEDDING_STORED"
        elif fc == 0 or result.get("error") == "no_face":
            out["face_status"] = "NO_FACE"
            out["face_error"] = "No face detected in voter photograph"
        elif fc > 1 or result.get("error") == "multiple_faces":
            out["face_status"] = "MULTIPLE_FACES"
            out["face_error"] = "Multiple faces detected in voter photograph"
        else:
            out["face_status"] = "FAILED"
            out["face_error"] = result.get("error") or "Face processing failed"
    except Exception as face_exc:  # noqa: BLE001
        out["face_status"] = "FAILED"
        out["face_error"] = str(face_exc)

    return out


def _upsert_voter(
    conn,
    *,
    job_id: str,
    source_pdf: str,
    extracted: Any,
    image_path: Optional[str],
    thumbnail_path: Optional[str],
    face_image_path: Optional[str],
    face_status: str,
    face_error: Optional[str],
    embedding: Optional[list[float]],
) -> tuple[str, str]:
    """Insert or update by voterId when present. Returns (voter id, action)."""
    voter_id = _sanitize_db_str(extracted.voter_id, 32)
    name = _sanitize_db_str(extracted.name, 200)
    relative_name = _sanitize_db_str(extracted.relative_name, 200)
    house_number = _sanitize_db_str(extracted.house_number, 64)
    part_number = _sanitize_db_str(extracted.part_number, 32)
    serial_number = _sanitize_db_str(extracted.serial_number, 32)
    address = _sanitize_db_str(extracted.address, 500)
    assembly = _sanitize_db_str(extracted.assembly_constituency, 200)
    relation_type = _sanitize_db_str(extracted.relation_type, 32)
    gender = _sanitize_db_str(extracted.gender, 32)
    face_error = _sanitize_db_str(face_error, 500)
    now = _utcnow()
    ward = _ensure_ward(conn, _sanitize_db_str(extracted.ward_number, 32))
    english_name = to_english_name(name)
    english_relative = to_english_name(relative_name)
    raw = json.dumps(
        {
            "raw_text": _sanitize_db_str(extracted.raw_text, 4000) or "",
            "raw_data": extracted.raw_data or {},
            "english_name": english_name,
        },
        ensure_ascii=False,
    )

    with conn.cursor() as cur:
        existing_id = None
        if voter_id:
            cur.execute('SELECT id FROM voters WHERE "voterId" = %s', (voter_id,))
            row = cur.fetchone()
            if row:
                existing_id = row[0]

        if existing_id:
            cur.execute(
                """
                UPDATE voters SET
                  name = COALESCE(%s, name),
                  "normalizedName" = COALESCE(%s, "normalizedName"),
                  "englishName" = COALESCE(%s, "englishName"),
                  "relativeName" = COALESCE(%s, "relativeName"),
                  "englishRelativeName" = COALESCE(%s, "englishRelativeName"),
                  "relationType" = COALESCE(%s, "relationType"),
                  "houseNumber" = COALESCE(%s, "houseNumber"),
                  age = COALESCE(%s, age),
                  gender = COALESCE(%s, gender),
                  "wardNumber" = COALESCE(%s, "wardNumber"),
                  "partNumber" = COALESCE(%s, "partNumber"),
                  "serialNumber" = COALESCE(%s, "serialNumber"),
                  address = COALESCE(%s, address),
                  "assemblyConstituency" = COALESCE(%s, "assemblyConstituency"),
                  "imagePath" = CASE WHEN %s IS NOT NULL THEN %s ELSE "imagePath" END,
                  "thumbnailPath" = CASE WHEN %s IS NOT NULL THEN %s ELSE "thumbnailPath" END,
                  "faceImagePath" = CASE WHEN %s IS NOT NULL THEN %s ELSE "faceImagePath" END,
                  "faceStatus" = %s,
                  "faceError" = %s,
                  "sourcePdf" = %s,
                  "sourcePage" = %s,
                  "importJobId" = %s,
                  "rawExtractedData" = %s::jsonb,
                  "updatedAt" = %s
                WHERE id = %s
                """,
                (
                    name,
                    _normalize_name(name),
                    english_name,
                    relative_name,
                    english_relative,
                    relation_type,
                    house_number,
                    extracted.age,
                    gender,
                    ward,
                    part_number,
                    serial_number,
                    address,
                    assembly,
                    image_path,
                    image_path,
                    thumbnail_path,
                    thumbnail_path,
                    face_image_path,
                    face_image_path,
                    face_status,
                    face_error,
                    source_pdf,
                    extracted.page_number,
                    job_id,
                    raw,
                    now,
                    existing_id,
                ),
            )
            vid = existing_id
            action = "updated"
        else:
            vid = _cuid_like()
            cur.execute(
                """
                INSERT INTO voters (
                  id, "voterId", name, "normalizedName", "englishName",
                  "relativeName", "englishRelativeName", "relationType",
                  "houseNumber", age, gender, "wardNumber", "partNumber", "serialNumber",
                  address, "assemblyConstituency", "imagePath", "thumbnailPath", "faceImagePath",
                  "faceStatus", "faceError", "sourcePdf", "sourcePage", "importJobId",
                  "rawExtractedData", "createdAt", "updatedAt"
                ) VALUES (
                  %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s
                )
                """,
                (
                    vid,
                    voter_id,
                    name,
                    _normalize_name(name),
                    english_name,
                    relative_name,
                    english_relative,
                    relation_type,
                    house_number,
                    extracted.age,
                    gender,
                    ward,
                    part_number,
                    serial_number,
                    address,
                    assembly,
                    image_path,
                    thumbnail_path,
                    face_image_path,
                    face_status,
                    face_error,
                    source_pdf,
                    extracted.page_number,
                    job_id,
                    raw,
                    now,
                    now,
                ),
            )
            action = "imported"

        if embedding is not None:
            literal = "[" + ",".join(str(float(x)) for x in embedding) + "]"
            cur.execute(
                """
                UPDATE voters
                SET face_embedding = %s::vector,
                    "faceStatus" = 'EMBEDDING_STORED',
                    "faceError" = NULL,
                    "updatedAt" = %s
                WHERE id = %s
                """,
                (literal, now, vid),
            )

    conn.commit()
    return vid, action


def _mark_failed(database_url: str, job_id: str, message: str) -> None:
    db = ReconnectingConnection(database_url)
    try:
        def write(conn):
            _add_error(conn, job_id, message)
            _update_job(
                conn,
                job_id,
                {
                    "status": "FAILED",
                    "errorSummary": message[:2000],
                    "completedAt": _utcnow(),
                },
            )

        db.run(write)
    except Exception:  # noqa: BLE001
        logger.exception("Could not persist FAILED status for job %s", job_id)
    finally:
        db.close()


def run_import_job(
    *,
    job_id: str,
    pdf_path: str,
    database_url: str,
    storage_path: str,
    neon_storage: Optional[dict[str, Any]] = None,
    skip_face_embeddings: bool = False,
) -> None:
    """
    Production default: extract text + photos and generate ArcFace embeddings
    (RetinaFace detector) during import so photo search works immediately.

    Set skip_face_embeddings=True only for fast text/photo-only imports.

    Connection strategy for Neon:
    1. Brief connect to mark PROCESSING / page count
    2. Close before PDF extraction (can take minutes)
    3. Reconnect for progress pings and voter upserts
    """
    global _active_import_job
    if neon_storage:
        configure_object_storage(neon_storage)
    with _lock:
        if job_id in _running_jobs:
            return
        if _active_import_job and _active_import_job != job_id:
            logger.warning(
                "Rejecting import %s — another import already running (%s)",
                job_id,
                _active_import_job,
            )
            busy_job = _active_import_job
        else:
            busy_job = None
            _running_jobs.add(job_id)
            _active_import_job = job_id

    if busy_job:
        _mark_failed(
            database_url,
            job_id,
            f"Another import is already running ({busy_job}). Wait for it to finish, then retry.",
        )
        return

    db = ReconnectingConnection(database_url)
    try:
        logger.info(
            "Import %s starting pdf=%s skip_faces=%s",
            job_id,
            pdf_path,
            skip_face_embeddings,
        )

        def mark_start(conn):
            _update_job(
                conn,
                job_id,
                {
                    "status": "PROCESSING",
                    "startedAt": _utcnow(),
                    "progressPercent": 3,
                    "errorSummary": None,
                },
            )

        db.run(mark_start)

        import fitz

        doc = fitz.open(pdf_path)
        total_pages = doc.page_count
        doc.close()
        logger.info("Import %s opened PDF pages=%s", job_id, total_pages)

        def mark_pages(conn):
            _update_job(
                conn,
                job_id,
                {
                    "totalPages": total_pages,
                    "progressPercent": 5,
                    "currentPage": 0,
                },
            )

        db.run(mark_pages)
        # Release connection before long PDF CPU work (Neon pooler kills idle)
        db.close()

        counters = {
            "pagesProcessed": 0,
            "totalRecordsDetected": 0,
            "recordsImported": 0,
            "recordsUpdated": 0,
            "recordsSkipped": 0,
            "recordsFailed": 0,
            "imagesExtracted": 0,
            "facesDetected": 0,
            "embeddingsGenerated": 0,
        }
        last_progress_at = 0.0

        def on_progress(info: dict[str, Any]) -> None:
            nonlocal last_progress_at
            now = time.monotonic()
            if info.get("event") == "page_done":
                counters["pagesProcessed"] = info["page"]
                # Throttle DB progress to avoid reconnect thrash (every ~3s or last page)
                if now - last_progress_at < 3.0 and info["page"] < total_pages:
                    return
                last_progress_at = now
                pct = int((info["page"] / max(total_pages, 1)) * 70) + 5

                def bump(conn):
                    _update_job(
                        conn,
                        job_id,
                        {
                            "pagesProcessed": info["page"],
                            "currentPage": info["page"],
                            "progressPercent": min(pct, 75),
                            "totalRecordsDetected": info.get(
                                "voters_so_far", counters["totalRecordsDetected"]
                            ),
                        },
                    )

                try:
                    db.run(bump)
                except Exception as prog_exc:  # noqa: BLE001
                    logger.warning("Progress update failed: %s", prog_exc)
                    db.close()
            elif info.get("event") == "page_error":
                counters["recordsFailed"] += 1

                def err(conn):
                    _add_error(conn, job_id, info.get("error", "page error"), page=info.get("page"))
                    _update_job(conn, job_id, {"recordsFailed": counters["recordsFailed"]})

                try:
                    db.run(err)
                except Exception as prog_exc:  # noqa: BLE001
                    logger.warning("Page error persist failed: %s", prog_exc)
                    db.close()

        extracted_list = process_pdf(pdf_path, on_progress=on_progress)
        counters["totalRecordsDetected"] = len(extracted_list)
        logger.info(
            "Import %s extracted %s records from %s pages",
            job_id,
            len(extracted_list),
            total_pages,
        )

        def after_extract(conn):
            _update_job(
                conn,
                job_id,
                {
                    "totalRecordsDetected": counters["totalRecordsDetected"],
                    "progressPercent": 78,
                },
            )

        db.run(after_extract)

        source_pdf = Path(pdf_path).name
        photo_workers = _import_workers("PHOTO", 6)
        db_workers = _import_workers("DB", 4)
        logger.info(
            "Import %s parallel save photo_workers=%s db_workers=%s records=%s",
            job_id,
            photo_workers,
            db_workers,
            len(extracted_list),
        )

        def prepare_record(item):
            image_path = None
            thumbnail_path = None
            face_image_path = None
            face_status = "PENDING"
            face_error = None
            embedding = None
            photo_error = None

            if item.photo_bytes:
                try:
                    stored = _process_and_store_photo(
                        storage_path,
                        item.photo_bytes,
                        skip_face_embeddings=skip_face_embeddings,
                    )
                    image_path = stored["image_path"]
                    thumbnail_path = stored["thumbnail_path"]
                    face_image_path = stored["face_image_path"]
                    face_status = stored["face_status"]
                    face_error = stored["face_error"]
                    embedding = stored["embedding"]
                    item.photo_bytes = None
                except Exception as img_exc:  # noqa: BLE001
                    photo_error = str(img_exc)
                    item.photo_bytes = None

            return {
                "item": item,
                "image_path": image_path,
                "thumbnail_path": thumbnail_path,
                "face_image_path": face_image_path,
                "face_status": face_status,
                "face_error": face_error,
                "embedding": embedding,
                "photo_error": photo_error,
                "has_image": bool(image_path),
                "faces": 1
                if face_status == "EMBEDDING_STORED"
                else (2 if face_status == "MULTIPLE_FACES" else 0),
                "embedded": face_status == "EMBEDDING_STORED",
            }

        prepared: list[dict[str, Any]] = []
        with ThreadPoolExecutor(
            max_workers=photo_workers, thread_name_prefix="import-photo"
        ) as photo_pool:
            futures = [photo_pool.submit(prepare_record, item) for item in extracted_list]
            done = 0
            for fut in as_completed(futures):
                prepared.append(fut.result())
                done += 1
                if done % 50 == 0 or done == len(futures):
                    pct = 78 + int(done / max(len(futures), 1) * 8)

                    def photo_prog(conn, p=pct, d=done):
                        _update_job(
                            conn,
                            job_id,
                            {
                                "progressPercent": min(p, 86),
                                "imagesExtracted": sum(1 for x in prepared if x["has_image"]),
                            },
                        )

                    try:
                        db.run(photo_prog)
                    except Exception:  # noqa: BLE001
                        db.close()

        counters_lock = threading.Lock()
        progress_done = {"n": 0}

        def persist_one(rec: dict[str, Any]) -> None:
            item = rec["item"]
            local_db = _thread_db(database_url)
            try:
                if rec["photo_error"]:

                    def photo_err(conn):
                        _add_error(
                            conn,
                            job_id,
                            f"Photo save failed: {rec['photo_error']}",
                            page=item.page_number,
                            record_ref=item.voter_id,
                        )

                    local_db.run(photo_err)

                if not item.voter_id and not item.name and not rec["image_path"]:
                    with counters_lock:
                        counters["recordsSkipped"] += 1
                    return

                def upsert(conn):
                    return _upsert_voter(
                        conn,
                        job_id=job_id,
                        source_pdf=source_pdf,
                        extracted=item,
                        image_path=rec["image_path"],
                        thumbnail_path=rec["thumbnail_path"],
                        face_image_path=rec.get("face_image_path"),
                        face_status=rec["face_status"],
                        face_error=rec["face_error"],
                        embedding=rec["embedding"],
                    )

                _vid, action = local_db.run(upsert)
                with counters_lock:
                    if rec["has_image"]:
                        counters["imagesExtracted"] += 1
                    if rec["embedded"]:
                        counters["embeddingsGenerated"] += 1
                        counters["facesDetected"] += 1
                    elif rec["faces"] > 1:
                        counters["facesDetected"] += rec["faces"]
                    if action == "updated":
                        counters["recordsUpdated"] += 1
                    else:
                        counters["recordsImported"] += 1
                    progress_done["n"] += 1
                    n = progress_done["n"]

                if n % 25 == 0 or n == len(prepared):
                    pct = 86 + int(n / max(len(prepared), 1) * 12)

                    def progress_write(conn, p=pct):
                        with counters_lock:
                            snap = dict(counters)
                        _update_job(
                            conn,
                            job_id,
                            {**snap, "progressPercent": min(p, 98)},
                        )

                    try:
                        local_db.run(progress_write)
                    except Exception:  # noqa: BLE001
                        local_db.close()
            except Exception as exc:  # noqa: BLE001
                with counters_lock:
                    counters["recordsFailed"] += 1
                    progress_done["n"] += 1
                logger.warning(
                    "Record failed job=%s page=%s voter=%s: %s",
                    job_id,
                    getattr(item, "page_number", None),
                    getattr(item, "voter_id", None),
                    exc,
                )

                def rec_err(conn):
                    _add_error(
                        conn,
                        job_id,
                        str(exc),
                        page=getattr(item, "page_number", None),
                        record_ref=getattr(item, "voter_id", None),
                    )

                try:
                    local_db.run(rec_err)
                except Exception:  # noqa: BLE001
                    local_db.close()

        with ThreadPoolExecutor(
            max_workers=db_workers, thread_name_prefix="import-db"
        ) as db_pool:
            list(db_pool.map(persist_one, prepared))

        status = "COMPLETED"
        if counters["recordsFailed"] > 0:
            status = "COMPLETED_WITH_ERRORS"

        def finish(conn):
            _update_job(
                conn,
                job_id,
                {
                    **counters,
                    "status": status,
                    "progressPercent": 100,
                    "completedAt": _utcnow(),
                    "currentPage": total_pages,
                },
            )

        db.run(finish)
        logger.info(
            "Import %s done status=%s imported=%s updated=%s failed=%s",
            job_id,
            status,
            counters["recordsImported"],
            counters["recordsUpdated"],
            counters["recordsFailed"],
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("Import job %s failed", job_id)
        db.close()
        _mark_failed(database_url, job_id, str(exc))
    finally:
        db.close()
        try:
            p = Path(pdf_path)
            if p.is_file() and ("/storage/temp/" in str(p) or "/temp/" in str(p)):
                p.unlink(missing_ok=True)
        except Exception:  # noqa: BLE001
            pass
        with _lock:
            _running_jobs.discard(job_id)
            if _active_import_job == job_id:
                _active_import_job = None


def start_import_async(**kwargs: Any) -> None:
    t = threading.Thread(target=run_import_job, kwargs=kwargs, daemon=True)
    t.start()
