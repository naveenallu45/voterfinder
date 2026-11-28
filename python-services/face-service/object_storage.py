"""
Neon Object Storage (S3-compatible) helper for voter images/PDFs.

Uses env / runtime config:
  NEON_STORAGE_BUCKET (default: voterfinderimages)
  AWS_ENDPOINT_URL_S3
  AWS_REGION
  AWS_ACCESS_KEY_ID
  AWS_SECRET_ACCESS_KEY
"""

from __future__ import annotations

import logging
import os
from typing import Any, Optional

logger = logging.getLogger("object_storage")

_client = None
_config: dict[str, Any] = {}


def configure(neon_storage: Optional[dict[str, Any]] = None) -> None:
    global _config, _client
    neon_storage = neon_storage or {}
    _config = {
        "bucket": neon_storage.get("bucket")
        or os.environ.get("NEON_STORAGE_BUCKET", "voterfinderimages"),
        "endpoint": neon_storage.get("endpoint") or os.environ.get("AWS_ENDPOINT_URL_S3"),
        "region": neon_storage.get("region") or os.environ.get("AWS_REGION"),
        "access_key_id": neon_storage.get("access_key_id")
        or os.environ.get("AWS_ACCESS_KEY_ID"),
        "secret_access_key": neon_storage.get("secret_access_key")
        or os.environ.get("AWS_SECRET_ACCESS_KEY"),
    }
    _client = None


def is_configured() -> bool:
    return bool(
        _config.get("endpoint")
        and _config.get("region")
        and _config.get("access_key_id")
        and _config.get("secret_access_key")
        and _config.get("bucket")
    )


def _get_client():
    global _client
    if _client is not None:
        return _client
    if not is_configured():
        raise RuntimeError("Neon Object Storage is not configured")
    try:
        import boto3
        from botocore.config import Config
    except ImportError as exc:
        raise RuntimeError("boto3 is required for Neon Object Storage") from exc

    _client = boto3.client(
        "s3",
        region_name=_config["region"],
        endpoint_url=_config["endpoint"],
        aws_access_key_id=_config["access_key_id"],
        aws_secret_access_key=_config["secret_access_key"],
        config=Config(s3={"addressing_style": "path"}),
    )
    return _client


def ensure_bucket() -> None:
    if not is_configured():
        return
    client = _get_client()
    bucket = _config["bucket"]
    try:
        client.head_bucket(Bucket=bucket)
    except Exception:
        try:
            client.create_bucket(Bucket=bucket)
        except Exception as exc:  # noqa: BLE001
            logger.warning("create_bucket %s: %s", bucket, exc)


def put_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    ensure_bucket()
    client = _get_client()
    client.put_object(
        Bucket=_config["bucket"],
        Key=key,
        Body=data,
        ContentType=content_type,
    )
    return key


def get_bytes(key: str) -> bytes:
    client = _get_client()
    resp = client.get_object(Bucket=_config["bucket"], Key=key)
    return resp["Body"].read()
