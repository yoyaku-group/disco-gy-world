"""Tests for the build_db orchestrator — schema creation and populate functions."""
import sys
import sqlite3
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import pytest
from build_db import create_db


@pytest.fixture
def tmp_db(tmp_path):
    """Create a temporary database with schema applied."""
    db_path = tmp_path / "test.db"
    conn = create_db(db_path)
    yield conn, db_path
    conn.close()


def test_create_db_creates_file(tmp_path):
    db_path = tmp_path / "test.db"
    conn = create_db(db_path)
    conn.close()
    assert db_path.exists()


def test_create_db_creates_releases_table(tmp_db):
    conn, _ = tmp_db
    tables = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='releases'"
    ).fetchall()
    assert len(tables) == 1


def test_create_db_creates_all_expected_tables(tmp_db):
    conn, _ = tmp_db
    expected = {
        "style_cooccurrence", "releases", "release_neighbors",
    }
    tables = {
        row[0] for row in
        conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }
    assert expected.issubset(tables), f"Missing tables: {expected - tables}"
    # Accounts live in the API's own file (packages/api/user_db.py). The corpus
    # is rebuilt from scratch, so nothing personal may be stored in it.
    assert not {"users", "user_collection"} & tables
    # Genres come from the files of the map, never from this database.
    assert not {"genres", "genre_links", "taxonomy_bridge"} & tables


def test_create_db_creates_indexes(tmp_db):
    conn, _ = tmp_db
    indexes = {
        row[0] for row in
        conn.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()
    }
    # The columns the API looks up or sorts by.
    assert {
        "idx_releases_year", "idx_releases_artist", "idx_releases_label",
    } <= indexes


def test_create_db_is_idempotent(tmp_path):
    """Running create_db twice on the same path should not error."""
    db_path = tmp_path / "test.db"
    conn1 = create_db(db_path)
    conn1.execute("INSERT INTO releases (discogs_id, title) VALUES (1, 'Test')")
    conn1.commit()
    conn1.close()

    conn2 = create_db(db_path)
    count = conn2.execute("SELECT COUNT(*) FROM releases").fetchone()[0]
    conn2.close()
    # IF NOT EXISTS means tables aren't recreated, data persists
    assert count == 1


def test_releases_table_columns(tmp_db):
    conn, _ = tmp_db
    cursor = conn.execute("PRAGMA table_info(releases)")
    columns = {row[1] for row in cursor.fetchall()}
    expected = {"id", "discogs_id", "title", "artist", "label", "catno",
                "country", "year", "format", "styles", "youtube_url",
                "sku", "shop_url"}
    assert expected == columns
