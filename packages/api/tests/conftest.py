"""Shared test setup: temporary databases, no network, no local credentials.

The routes open the user database while they are being imported, so every path
is redirected here, before `packages.api.main` is imported.
"""

import atexit
import json
import os
import shutil
import sqlite3
import tempfile
from pathlib import Path

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from packages.api import artwork, db, discogs_client, library, limits, user_db
from packages.api.tests.fake_discogs import CONSUMER_KEY, CONSUMER_SECRET, FakeDiscogs

_TMP = Path(tempfile.mkdtemp(prefix="discoworld-api-tests-"))
atexit.register(shutil.rmtree, _TMP, ignore_errors=True)

user_db._USER_DB_PATHS = [_TMP / "users.db"]
artwork._CACHE_PATHS = [_TMP / "artwork_cache.db"]

# A developer's own Discogs keys must not change what the tests exercise.
discogs_client.DISCOGS_TOKEN = ""
discogs_client.DISCOGS_CONSUMER_KEY = ""
discogs_client.DISCOGS_CONSUMER_SECRET = ""
for _name in ("DISCOGS_SIGN_IN", "DISCOWORLD_ORIGIN", "WORLD_DEV", "WORLD_SECRET_KEY"):
    os.environ.pop(_name, None)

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


@pytest.fixture()
def shelf(monkeypatch, tmp_path):
    """Put more releases in the catalogue, for one test."""
    path = tmp_path / "corpus.db"
    shutil.copy(db.DB_PATHS[0], path)
    monkeypatch.setattr(db, "DB_PATHS", [path])

    def add(*discogs_ids, artist="Somebody", label="Somewhere"):
        conn = sqlite3.connect(path)
        conn.executemany(
            "INSERT INTO releases (discogs_id, title, artist, label, year, styles) "
            "VALUES (?, 'Untitled', ?, ?, 2001, '[]')",
            [(n, artist, label) for n in discogs_ids],
        )
        conn.commit()
        conn.close()

    return add


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    """Fail a test that would reach a real server. Fakes listen on 127.0.0.1."""
    send = httpx.HTTPTransport.handle_request
    send_async = httpx.AsyncHTTPTransport.handle_async_request

    def check(request):
        if request.url.host != "127.0.0.1":
            raise AssertionError(f"unexpected network call: {request.method} {request.url}")

    def handle(self, request):
        check(request)
        return send(self, request)

    async def handle_async(self, request):
        check(request)
        return await send_async(self, request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handle)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle_async)


@pytest.fixture(scope="module")
def client():
    from packages.api.main import app

    with TestClient(app) as c:
        yield c


@pytest.fixture(autouse=True)
def _fresh_limits():
    """Every test starts as a new visitor, with a full Discogs allowance."""
    limits.reset()
    yield
    limits.reset()


# ---------------------------------------------------------------------------
# Sign-in, with a fake Discogs
# ---------------------------------------------------------------------------

SITE = "https://world.example"


@pytest.fixture()
def discogs(monkeypatch):
    """The site with its Discogs sign-in switched on, and a Discogs to talk to."""
    fake = FakeDiscogs()
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda _self, r: fake.handle(r))
    monkeypatch.setattr(discogs_client, "DISCOGS_CONSUMER_KEY", CONSUMER_KEY)
    monkeypatch.setattr(discogs_client, "DISCOGS_CONSUMER_SECRET", CONSUMER_SECRET)
    monkeypatch.setenv("DISCOWORLD_ORIGIN", SITE)
    monkeypatch.setenv("WORLD_SECRET_KEY", Fernet.generate_key().decode())
    user_db.init_user_db()
    with user_db.get_user_db() as conn:
        for table in ("users", "user_collection", "sessions", "sign_ins"):
            conn.execute(f"DELETE FROM {table}")
        conn.commit()
    library._paused_until.clear()
    return fake


class Browser(TestClient):
    """One visitor's browser: its own cookies, and the headers a page sends."""

    def __init__(self, address="203.0.113.7"):
        from packages.api.main import app

        super().__init__(
            app, base_url=SITE, client=("127.0.0.1", 50000), follow_redirects=False,
            headers={"X-Real-IP": address, "Sec-Fetch-Site": "same-origin"},
        )

    def request(self, method, url, **kwargs):
        if method not in ("GET", "HEAD") and kwargs.get("headers") is None:
            kwargs["headers"] = {"Origin": SITE}
        return super().request(method, url, **kwargs)

    def start(self, **params) -> str:
        answer = self.get("/api/auth/discogs/login", params=params)
        assert answer.status_code == 200, answer.text
        return answer.json()["authorize_url"]

    def follow(self, address):
        """What the browser does when another site sends it to `address`."""
        return self.get(address, headers={"Sec-Fetch-Site": "cross-site"})

    def sign_in(self, discogs, username, **params):
        answer = self.follow(discogs.approve(self.start(**params), username))
        assert answer.status_code == 303, answer.text
        return answer

    @property
    def me(self):
        return self.get("/api/auth/me").json()


@pytest.fixture()
def new_browser(discogs):
    """Open a browser, optionally from a given address."""
    return Browser
