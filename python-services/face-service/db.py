"""Neon-safe PostgreSQL helpers for long-running imports."""

from __future__ import annotations

import logging
from typing import Any, Optional
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import psycopg2

logger = logging.getLogger("db")

_UNSUPPORTED_DSN_PARAMS = {
    "pgbouncer",
    "schema",
    "pool_timeout",
    "connection_limit",
    "connect_timeout_ms",
}


def prefer_direct_url(database_url: str) -> str:
    """
    Convert Neon pooled host (...-pooler...) to direct host for long imports.
    PgBouncer transaction pooling drops idle connections during PDF work.
    """
    parsed = urlparse(database_url)
    host = parsed.hostname or ""
    if "-pooler." in host:
        new_host = host.replace("-pooler.", ".", 1)
        userinfo = ""
        if parsed.username:
            userinfo = parsed.username
            if parsed.password:
                userinfo += f":{parsed.password}"
            userinfo += "@"
        netloc = f"{userinfo}{new_host}"
        if parsed.port:
            netloc += f":{parsed.port}"
        parsed = parsed._replace(netloc=netloc)
        logger.info("Using direct Neon host for import: %s", new_host)
    return urlunparse(parsed)


def sanitize_database_url(database_url: str) -> str:
    parsed = urlparse(database_url)
    query = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=True)
        if k.lower() not in _UNSUPPORTED_DSN_PARAMS
    ]
    return urlunparse(parsed._replace(query=urlencode(query)))


class ReconnectingConnection:
    """Short-lived Neon connections with automatic reconnect."""

    def __init__(self, database_url: str):
        self.database_url = sanitize_database_url(prefer_direct_url(database_url))
        self.conn: Any = None

    def connect(self):
        self.close()
        self.conn = psycopg2.connect(self.database_url)
        self.conn.autocommit = False
        return self.conn

    def close(self) -> None:
        if self.conn is not None:
            try:
                self.conn.close()
            except Exception:  # noqa: BLE001
                pass
            self.conn = None

    def ensure(self):
        if self.conn is None or self.conn.closed:
            return self.connect()
        try:
            with self.conn.cursor() as cur:
                cur.execute("SELECT 1")
            return self.conn
        except Exception:  # noqa: BLE001
            logger.warning("DB connection lost; reconnecting")
            return self.connect()

    def run(self, fn, *, retries: int = 3):
        last_exc: Optional[Exception] = None
        for attempt in range(retries):
            try:
                conn = self.ensure()
                result = fn(conn)
                return result
            except (psycopg2.OperationalError, psycopg2.InterfaceError) as exc:
                last_exc = exc
                logger.warning("DB op failed (attempt %s/%s): %s", attempt + 1, retries, exc)
                self.close()
        assert last_exc is not None
        raise last_exc
