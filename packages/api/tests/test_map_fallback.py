"""Without a corpus file, the release routes answer from the records of the map."""

import pytest

from packages.api import db, map_data


@pytest.fixture()
def map_record(monkeypatch, tmp_path):
    """Hide the corpus; return a record of the map to look for."""
    monkeypatch.setattr(db, "DB_PATHS", [tmp_path / "absent.db"])
    # "/" cannot be part of a name in the artist and label URLs.
    return next(
        record for records in map_data.current().records.values() for record in records
        if record["artist"].isalnum() and record["label"].isalnum()
    )


def test_health_names_the_map(client, map_record):
    assert client.get("/api/health").json()["releases"] == "map"


def test_health_names_the_corpus(client):
    assert client.get("/api/health").json()["releases"] == "corpus"


def test_an_empty_corpus_file_does_not_hide_the_map(client, monkeypatch, tmp_path):
    import sqlite3

    empty = tmp_path / "empty.db"
    conn = sqlite3.connect(empty)
    conn.executescript(db._SCHEMA_PATH.read_text())
    conn.close()
    monkeypatch.setattr(db, "DB_PATHS", [empty])
    assert client.get("/api/health").json()["releases"] == "map"
    assert client.get("/api/releases").json()["total"] > 0


def test_release_filters(client, map_record):
    for params in (
        {"label": map_record["label"], "limit": 100},
        {"q": map_record["title"], "limit": 100},
    ):
        data = client.get("/api/releases", params=params).json()
        ids = {r["discogs_id"] for r in data["releases"]}
        assert map_record["discogsId"] in ids


def test_artist_and_label_pages(client, map_record):
    for url in (
        f"/api/artists/{map_record['artist']}/releases",
        f"/api/labels/{map_record['label']}/releases",
    ):
        r = client.get(url, params={"limit": 200})
        assert r.status_code == 200
        ids = {rel["discogs_id"] for rel in r.json()["releases"]}
        assert map_record["discogsId"] in ids


def test_each_genre_name_leads_to_its_genre():
    """The records of the map carry the name of their genre as their style."""
    lost = [g.slug for g in map_data.current().genres.values() if not db.genres_of_release([g.name])]
    assert not lost


def test_the_genres_of_an_artist_are_those_of_the_map(client, map_record):
    timeline = client.get(f"/api/artists/{map_record['artist']}/timeline").json()
    assert timeline["genres"] and {g["slug"] for g in timeline["genres"]} <= set(map_data.current().genres)
