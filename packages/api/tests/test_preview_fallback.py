"""Without a corpus file, the release routes answer from the browser preview."""

import json

import pytest

from packages.api import db


@pytest.fixture()
def preview_release(monkeypatch, tmp_path):
    """Hide the corpus; return a preview release to look for."""
    monkeypatch.setattr(db, "DB_PATHS", [tmp_path / "absent.db"])
    preview = json.loads(db._find_json("releases_preview.json").read_text())
    # "/" cannot be part of a name in the artist and label URLs.
    return next(
        r for r in preview["releases"]
        if r["artist"].isalnum() and r["label"].isalnum()
    )


def test_health_names_the_preview(client, preview_release):
    assert client.get("/api/health").json()["releases"] == "preview"


def test_health_names_the_corpus(client):
    assert client.get("/api/health").json()["releases"] == "corpus"


def test_an_empty_corpus_file_does_not_hide_the_preview(client, monkeypatch, tmp_path):
    import sqlite3

    empty = tmp_path / "empty.db"
    conn = sqlite3.connect(empty)
    conn.executescript(db._SCHEMA_PATH.read_text())
    conn.close()
    monkeypatch.setattr(db, "DB_PATHS", [empty])
    assert client.get("/api/health").json()["releases"] == "preview"
    assert client.get("/api/releases").json()["total"] > 0


def test_release_filters(client, preview_release):
    for params in (
        {"label": preview_release["label"], "limit": 100},
        {"q": preview_release["title"], "limit": 100},
    ):
        data = client.get("/api/releases", params=params).json()
        ids = {r["discogs_id"] for r in data["releases"]}
        assert int(preview_release["id"]) in ids


def test_artist_and_label_pages(client, preview_release):
    for url in (
        f"/api/artists/{preview_release['artist']}/releases",
        f"/api/labels/{preview_release['label']}/releases",
    ):
        r = client.get(url, params={"limit": 200})
        assert r.status_code == 200
        ids = {rel["discogs_id"] for rel in r.json()["releases"]}
        assert int(preview_release["id"]) in ids
