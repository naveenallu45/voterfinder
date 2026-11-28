"""Backfill ArcFace embeddings for voters that have photos but no embedding."""

from __future__ import annotations

import logging
import os
import threading
from pathlib import Path
from typing import Any, Optional

from db import ReconnectingConnection
from face_engine import decode_image, generate_embedding
from image_processing import encode_png
from object_storage import configure as configure_object_storage
from object_storage import get_bytes as object_get_bytes
from object_storage import is_configured as object_storage_configured
from object_storage import put_bytes as object_put_bytes

logger = logging.getLogger("embedding_backfill")

_lock = threading.Lock()
_running = False
_status: dict[str, Any] = {
    "running": False,
    "processed": 0,
    "stored": 0,
    "failed": 0,
    "skipped": 0,
    "remaining": 0,
    "error": None,
}


def get_status() -> dict[str, Any]:
    with _lock:
        return dict(_status)


def _set(**kwargs: Any) -> None:
    with _lock:
        _status.update(kwargs)


def _load_photo(storage_path: str, image_path: str) -> Optional[bytes]:
    if not image_path:
        return None
    if object_storage_configured():
        try:
            return object_get_bytes(image_path)
        except Exception as exc:  # noqa: BLE001
            logger.warning("S3 get failed %s: %s", image_path, exc)
    root = Path(storage_path).resolve()
    local = root / image_path
    if local.is_file():
        return local.read_bytes()
    # Also try as absolute / relative without root
    p = Path(image_path)
    if p.is_file():
        return p.read_bytes()
    return None


def run_backfill(
    *,
    database_url: str,
    storage_path: str,
    neon_storage: Optional[dict[str, Any]] = None,
    batch_size: int = 50,
    limit: Optional[int] = None,
    force_reindex: bool = False,
) -> None:
    global _running
    with _lock:
        if _running:
            return
        _running = True
        _status.update(
            {
                "running": True,
                "processed": 0,
                "stored": 0,
                "failed": 0,
                "skipped": 0,
                "remaining": 0,
                "error": None,
            }
        )

    if neon_storage:
        configure_object_storage(neon_storage)
    elif not object_storage_configured():
        configure_object_storage({})

    db = ReconnectingConnection(database_url)
    try:
        if force_reindex:

            def reset(conn):
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        UPDATE voters
                        SET face_embedding = NULL,
                            "faceStatus" = 'PENDING',
                            "faceError" = NULL,
                            "updatedAt" = NOW()
                        WHERE "imagePath" IS NOT NULL
                          AND "imagePath" <> ''
                        """
                    )
                    n = cur.rowcount
                conn.commit()
                return n

            reset_n = db.run(reset)
            logger.info("Force reindex: cleared %s voter embeddings", reset_n)

        processed = stored = failed = skipped = 0
        total_limit = limit

        while True:
            if total_limit is not None and processed >= total_limit:
                break

            take = batch_size
            if total_limit is not None:
                take = min(batch_size, total_limit - processed)

            def fetch(conn):
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT id, "imagePath"
                        FROM voters
                        WHERE "imagePath" IS NOT NULL
                          AND "imagePath" <> ''
                          AND face_embedding IS NULL
                          AND "faceStatus" IN (
                            'PENDING', 'FAILED', 'DETECTED',
                            'NO_FACE', 'MULTIPLE_FACES'
                          )
                        ORDER BY "updatedAt" ASC
                        LIMIT %s
                        """,
                        (take,),
                    )
                    return cur.fetchall()

            rows = db.run(fetch)
            if not rows:
                break

            def count_remaining(conn):
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT COUNT(*) FROM voters
                        WHERE "imagePath" IS NOT NULL
                          AND face_embedding IS NULL
                          AND "faceStatus" IN (
                            'PENDING', 'FAILED', 'DETECTED',
                            'NO_FACE', 'MULTIPLE_FACES'
                          )
                        """
                    )
                    return int(cur.fetchone()[0])

            remaining = db.run(count_remaining)
            _set(remaining=remaining)

            for vid, image_path in rows:
                processed += 1
                try:
                    photo = _load_photo(storage_path, image_path)
                    if not photo:
                        skipped += 1

                        def mark_missing(conn):
                            with conn.cursor() as cur:
                                cur.execute(
                                    """
                                    UPDATE voters
                                    SET "faceStatus" = 'FAILED',
                                        "faceError" = %s,
                                        "updatedAt" = NOW()
                                    WHERE id = %s
                                    """,
                                    ("Photo file missing for embedding", vid),
                                )
                            conn.commit()

                        db.run(mark_missing)
                        continue

                    img = decode_image(photo)
                    result = generate_embedding(img)
                    fc = result.get("face_count", 0)
                    emb = result.get("embedding")

                    if fc == 1 and emb:
                        literal = "[" + ",".join(str(float(x)) for x in emb) + "]"
                        face_key = None
                        face_112 = result.get("face_112")
                        if face_112 is not None:
                            face_key = f"voters/faces/{vid}.png"
                            face_png = encode_png(face_112)
                            if object_storage_configured():
                                object_put_bytes(face_key, face_png, "image/png")
                            else:
                                fp = Path(storage_path).resolve() / face_key
                                fp.parent.mkdir(parents=True, exist_ok=True)
                                fp.write_bytes(face_png)

                        def store(conn, fk=face_key):
                            with conn.cursor() as cur:
                                cur.execute(
                                    """
                                    UPDATE voters
                                    SET face_embedding = %s::vector,
                                        "faceImagePath" = COALESCE(%s, "faceImagePath"),
                                        "faceStatus" = 'EMBEDDING_STORED',
                                        "faceError" = NULL,
                                        "updatedAt" = NOW()
                                    WHERE id = %s
                                    """,
                                    (literal, fk, vid),
                                )
                            conn.commit()

                        db.run(store)
                        stored += 1
                    elif fc == 0 or result.get("error") == "no_face":

                        def mark_noface(conn):
                            with conn.cursor() as cur:
                                cur.execute(
                                    """
                                    UPDATE voters
                                    SET "faceStatus" = 'NO_FACE',
                                        "faceError" = %s,
                                        "updatedAt" = NOW()
                                    WHERE id = %s
                                    """,
                                    ("No face detected in voter photograph", vid),
                                )
                            conn.commit()

                        db.run(mark_noface)
                        skipped += 1
                    elif fc > 1:

                        def mark_multi(conn):
                            with conn.cursor() as cur:
                                cur.execute(
                                    """
                                    UPDATE voters
                                    SET "faceStatus" = 'MULTIPLE_FACES',
                                        "faceError" = %s,
                                        "updatedAt" = NOW()
                                    WHERE id = %s
                                    """,
                                    ("Multiple faces detected in voter photograph", vid),
                                )
                            conn.commit()

                        db.run(mark_multi)
                        skipped += 1
                    else:
                        failed += 1

                        def mark_fail(conn, err=result.get("error") or "Face processing failed"):
                            with conn.cursor() as cur:
                                cur.execute(
                                    """
                                    UPDATE voters
                                    SET "faceStatus" = 'FAILED',
                                        "faceError" = %s,
                                        "updatedAt" = NOW()
                                    WHERE id = %s
                                    """,
                                    (str(err)[:500], vid),
                                )
                            conn.commit()

                        db.run(mark_fail)
                except Exception as exc:  # noqa: BLE001
                    failed += 1
                    logger.warning("Embedding failed voter=%s: %s", vid, exc)

                    def mark_exc(conn, msg=str(exc)):
                        with conn.cursor() as cur:
                            cur.execute(
                                """
                                UPDATE voters
                                SET "faceStatus" = 'FAILED',
                                    "faceError" = %s,
                                    "updatedAt" = NOW()
                                WHERE id = %s
                                """,
                                (msg[:500], vid),
                            )
                        conn.commit()

                    try:
                        db.run(mark_exc)
                    except Exception:  # noqa: BLE001
                        db.close()

                _set(
                    processed=processed,
                    stored=stored,
                    failed=failed,
                    skipped=skipped,
                )
                if processed % 10 == 0:
                    logger.info(
                        "Backfill progress processed=%s stored=%s failed=%s skipped=%s",
                        processed,
                        stored,
                        failed,
                        skipped,
                    )

        logger.info(
            "Backfill done processed=%s stored=%s failed=%s skipped=%s",
            processed,
            stored,
            failed,
            skipped,
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("Backfill crashed")
        _set(error=str(exc))
    finally:
        db.close()
        with _lock:
            _running = False
            _status["running"] = False


def start_backfill_async(**kwargs: Any) -> bool:
    with _lock:
        if _running:
            return False
    t = threading.Thread(target=run_backfill, kwargs=kwargs, daemon=True)
    t.start()
    return True
