"""Shared test setup: temporary databases, no network, no local credentials.

The routes open the user database while they are being imported, so every path
is redirected here, before `packages.api.main` is imported.
"""

import atexit
import json
import shutil
import sqlite3
import tempfile
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from packages.api import artwork, db, discogs_client, user_db

_TMP = Path(tempfile.mkdtemp(prefix="discoworld-api-tests-"))
atexit.register(shutil.rmtree, _TMP, ignore_errors=True)

user_db._USER_DB_PATHS = [_TMP / "users.db"]
artwork._CACHE_PATHS = [_TMP / "artwork_cache.db"]

# A developer's own Discogs keys must not change what the tests exercise.
discogs_client.DISCOGS_TOKEN = ""
discogs_client.DISCOGS_CONSUMER_KEY = ""
discogs_client.DISCOGS_CONSUMER_SECRET = ""

# ---------------------------------------------------------------------------
# Corpus
# ---------------------------------------------------------------------------
# The full corpus is built offline and is not in the repository. Without it the
# API serves the browser preview, whose content changes each time it is
# regenerated. The tests use this small corpus, in the real schema, so they
# know what the answers must be. test_preview_fallback.py covers the other source.

_NAMED_RELEASES = [
    # discogs_id, title, artist, label, catno, country, year, styles
    (1, "Stockholm", "The Persuader", "Svek", "SK032", "Sweden", 1999, ["Deep House"]),
    (3, "Profound Sounds Vol. 1", "Josh Wink", "Ruffhouse Records", "CK 63628", "US", 1999,
     ["Techno", "Tech House"]),
]
_FILLER_RELEASES = [
    (1000 + i, f"Untitled {i}", f"Test Artist {i}", f"Test Label {i % 3}", f"TL{i:03d}",
     ["Germany", "UK"][i % 2], 1996 + i, ["House"] if i % 2 else ["Techno"])
    for i in range(12)
]


def _build_corpus(path: Path) -> Path:
    conn = sqlite3.connect(path)
    conn.executescript(db._SCHEMA_PATH.read_text())
    conn.executemany(
        "INSERT INTO releases (discogs_id, title, artist, label, catno, country, year, "
        "format, styles) VALUES (?, ?, ?, ?, ?, ?, ?, 'Vinyl', ?)",
        [(*row[:-1], json.dumps(row[-1])) for row in _NAMED_RELEASES + _FILLER_RELEASES],
    )
    conn.execute("INSERT INTO release_neighbors VALUES (1, 2, 0.9), (1, 3, 0.4)")
    conn.execute("INSERT INTO genres (id, name, slug) VALUES (1, 'Deep House', 'deephouse')")
    conn.execute("INSERT INTO taxonomy_bridge (discogs_style, genre_id) VALUES ('Deep House', 1)")
    conn.commit()
    conn.close()
    return path


db.DB_PATHS = [_build_corpus(_TMP / "corpus.db")]


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    """Fail a test that would reach a real server instead of a fake."""

    def refuse(self, request):
        raise AssertionError(f"unexpected network call: {request.method} {request.url}")

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", refuse)


@pytest.fixture(scope="module")
def client():
    from packages.api.main import app

    with TestClient(app) as c:
        yield c
