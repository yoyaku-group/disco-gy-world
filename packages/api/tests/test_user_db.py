"""User database: first start on an empty disk, and upgrade of an older file."""

import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from packages.api import user_db

ROOT = Path(__file__).resolve().parents[3]

# The tables as they were before `users.session_token` was part of the schema.
OLD_SCHEMA = """
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    discogs_username TEXT UNIQUE,
    access_token TEXT,
    access_secret TEXT,
    avatar_url TEXT,
    synced_at DATETIME
);
CREATE TABLE user_collection (
    user_id INTEGER REFERENCES users(id),
    release_id INTEGER,
    discogs_release_id INTEGER,
    rating INTEGER,
    date_added DATETIME,
    source TEXT DEFAULT 'collection',
    PRIMARY KEY (user_id, discogs_release_id)
);
INSERT INTO users VALUES (7, 'digger', 'token', 'secret', 'https://img.example/a.jpg', '2026-01-02');
INSERT INTO users VALUES (9, 'crate_owner', NULL, NULL, NULL, NULL);
INSERT INTO user_collection VALUES (7, 11, 1, 5, '2026-01-01', 'collection');
INSERT INTO user_collection VALUES (7, 12, 3, 0, '2026-01-01', 'wantlist');
"""

# Run in a new process: the point is what one single start of the app does.
# Every Discogs call is replaced by a fake.
_START_AND_LOG_IN = """
import json, sys
from pathlib import Path
from unittest.mock import patch

from packages.api import user_db
user_db._USER_DB_PATHS = [Path(sys.argv[1])]

from fastapi.testclient import TestClient
from packages.api.main import app

auth = "packages.api.routes.auth."
with (
    TestClient(app) as client,
    patch(auth + "oauth_configured", return_value=False),
    patch(auth + "DISCOGS_TOKEN", "fake-token"),
    patch(auth + "fetch_identity", return_value={"username": "digger"}),
    patch(auth + "fetch_user_profile", return_value={"avatar_url": ""}),
):
    login = client.get("/api/auth/discogs/login")
    assert login.status_code == 200, login.text
    token = login.json()["session_token"]
    me = client.get("/api/auth/me", params={"session_token": token})
print(json.dumps(me.json()))
"""


@pytest.fixture()
def old_db(tmp_path):
    path = tmp_path / "old_users.db"
    conn = sqlite3.connect(path)
    conn.executescript(OLD_SCHEMA)
    conn.close()
    return path


def _rows(path, sql):
    conn = sqlite3.connect(path)
    try:
        return conn.execute(sql).fetchall()
    finally:
        conn.close()


def _start_and_log_in(path):
    result = subprocess.run(
        [sys.executable, "-c", _START_AND_LOG_IN, str(path)],
        cwd=ROOT, capture_output=True, text=True, timeout=120,
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_first_start_on_an_empty_database_can_log_in(tmp_path):
    path = tmp_path / "users.db"
    sqlite3.connect(path).close()
    me = _start_and_log_in(path)
    assert me["authenticated"] is True
    assert me["user"]["discogs_username"] == "digger"


def test_first_start_on_an_older_database_can_log_in(old_db):
    me = _start_and_log_in(old_db)
    assert me["authenticated"] is True
    assert me["user"]["id"] == 7  # the existing account, not a new one
    assert _rows(old_db, "SELECT COUNT(*) FROM users") == [(2,)]


def test_upgrade_adds_the_column_and_keeps_every_row(old_db, monkeypatch):
    monkeypatch.setattr(user_db, "_USER_DB_PATHS", [old_db])
    users = _rows(old_db, "SELECT * FROM users ORDER BY id")
    collection = _rows(old_db, "SELECT * FROM user_collection ORDER BY release_id")

    user_db.init_user_db()
    user_db.init_user_db()  # every later start runs it again

    assert _rows(old_db, "SELECT * FROM users ORDER BY id") == [(*u, None) for u in users]
    assert _rows(old_db, "SELECT * FROM user_collection ORDER BY release_id") == collection


def test_new_and_upgraded_databases_have_the_same_columns(old_db, tmp_path, monkeypatch):
    new_db = tmp_path / "new_users.db"
    for path in (old_db, new_db):
        monkeypatch.setattr(user_db, "_USER_DB_PATHS", [path])
        user_db.init_user_db()
    sql = "SELECT name, type FROM pragma_table_info('users') ORDER BY cid"
    assert _rows(old_db, sql) == _rows(new_db, sql)
