"""What the API says about itself: errors, documentation, other origins, logs."""

import json
import logging
import subprocess
import sys
from pathlib import Path

import pytest

from packages.api import logs

ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize("path", [
    "/api/genres/zz-unknown-zz", "/api/cities/zz-unknown-zz", "/api/cities/zz-unknown-zz/artists",
    "/api/releases?limit=zz-unknown-zz", "/api/recommendations/zz-unknown-zz",
    "/api/zz-unknown-zz",
])
def test_an_error_does_not_repeat_the_question(client, path):
    answer = client.get(path)
    assert answer.status_code in (400, 404, 422)
    assert isinstance(answer.json()["detail"], str)
    assert "zz-unknown-zz" not in answer.text


def test_an_unexpected_error_says_nothing_about_itself(client, monkeypatch):
    from fastapi.testclient import TestClient
    from packages.api.main import app
    from packages.api.routes import search

    def broken(*_):
        raise RuntimeError("/srv/private/path.db is locked")

    monkeypatch.setattr(search, "_search_names", broken)
    answer = TestClient(app, raise_server_exceptions=False).get("/api/search/unified?q=a")
    assert answer.status_code == 500
    assert "private" not in answer.text and "RuntimeError" not in answer.text


@pytest.mark.parametrize("path", [
    "/api/genre-edits", "/api/contributors/stats", "/api/contributors/leaderboard", "/api/paths/popular",
    "/api/preview/youtube?artist=a&title=b", "/api/recommendations/collaborative?discogs_username=a",
    "/api/collection/sync",
])
def test_routes_the_site_does_not_use_are_gone(client, path):
    assert client.get(path).status_code in (404, 405, 422)
    from packages.api.main import app
    assert path.split("?")[0] not in app.openapi()["paths"]


@pytest.mark.parametrize("method,path", [
    ("GET", "/api/artwork?ids=1"),
    ("GET", "/api/collection"), ("GET", "/api/collection/wantlist"), ("GET", "/api/collection/stats"),
    ("GET", "/api/wantlist/ids"), ("PUT", "/api/wantlist/5"), ("DELETE", "/api/wantlist/5"),
    ("GET", "/api/taste-profile"), ("GET", "/api/recommendations/personal"),
    ("GET", "/api/crate-neighbors/1"), ("GET", "/api/releases/community-rankings"),
])
def test_a_removed_address_answers_like_an_unknown_one(client, method, path):
    answer = client.request(method, path)
    unknown = client.request(method, "/api/zz-unknown-zz")
    assert (answer.status_code, answer.json()) == (unknown.status_code, unknown.json())
    assert (answer.status_code, answer.json()) == (404, {"detail": "Not Found"})


# Run in a new process: the mode is chosen when the app starts.
_ASK = """
import json, sys, tempfile
from pathlib import Path
from packages.api import user_db
user_db._USER_DB_PATHS = [Path(tempfile.mkdtemp()) / "users.db"]
from fastapi.testclient import TestClient
from packages.api.main import app
client = TestClient(app)
pages = {p: client.get(p).status_code for p in ("/api/docs", "/api/openapi.json", "/docs", "/redoc", "/openapi.json")}
origins = {}
for origin in ("http://localhost:5173", "https://world.example", "https://other.example"):
    answer = client.get("/api/health", headers={"Origin": origin})
    origins[origin] = answer.headers.get("access-control-allow-origin")
print(json.dumps([pages, origins]))
"""


def _ask(**env):
    base = {"PATH": "/usr/bin:/bin", "HOME": str(Path.home()), "DISCOWORLD_ORIGIN": "https://world.example"}
    result = subprocess.run([sys.executable, "-c", _ASK], cwd=ROOT, capture_output=True, text=True,
                            timeout=120, env={**base, **env})
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_online_there_is_no_documentation_and_no_other_origin():
    pages, origins = _ask()
    assert set(pages.values()) == {404}
    assert set(origins.values()) == {None}


def test_in_development_both_are_there():
    pages, origins = _ask(WORLD_DEV="1")
    assert pages["/api/docs"] == pages["/api/openapi.json"] == 200
    assert origins == {"http://localhost:5173": "http://localhost:5173",
                       "https://world.example": None, "https://other.example": None}


def test_the_access_log_keeps_the_path_only(caplog):
    logs.keep_logs_short()
    logs.keep_logs_short()  # harmless twice
    logger = logging.getLogger("uvicorn.access")
    with caplog.at_level(logging.INFO, logger="uvicorn.access"):
        logger.info('%s - "%s %s HTTP/%s" %d', "127.0.0.1:1", "GET",
                    "/api/auth/discogs/callback?oauth_token=abc&oauth_verifier=def", "1.1", 303)
    assert "/api/auth/discogs/callback " in caplog.text
    assert "abc" not in caplog.text and "def" not in caplog.text
    assert not logging.getLogger("httpx").isEnabledFor(logging.INFO)
