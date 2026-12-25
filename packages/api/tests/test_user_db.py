"""User database: first start on an empty disk, and upgrade of an older file."""

import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from packages.api import user_db

ROOT = Path(__file__).resolve().parents[3]

# The two shapes the file had before: without, then with `users.session_token`.
_OLD_USERS = """
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    discogs_username TEXT UNIQUE,
    access_token TEXT,
    access_secret TEXT,
    avatar_url TEXT,
    synced_at DATETIME{session_column}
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
INSERT INTO users VALUES (7, 'digger', 'old-value-a', 'old-value-b', 'https://img.example/a.jpg', '2026-01-02'{session_value});
INSERT INTO users VALUES (9, 'crate_owner', NULL, NULL, NULL, NULL{no_session});
INSERT INTO user_collection VALUES (7, 11, 1, 5, '2026-01-01', 'collection');
INSERT INTO user_collection VALUES (7, 12, 3, 0, '2026-01-01', 'wantlist');
"""
OLD_SHAPES = {
    "first": _OLD_USERS.format(session_column="", session_value="", no_session=""),
    "second": _OLD_USERS.format(
        session_column=",\n    session_token TEXT", session_value=", 'old-value-c'", no_session=", NULL"),
}


@pytest.fixture(params=OLD_SHAPES)
def old_db(tmp_path, request):
    path = tmp_path / "old_users.db"
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(OLD_SHAPES[request.param])
    conn.close()
    return path


def _rows(path, sql):
    conn = sqlite3.connect(path)
    try:
        return conn.execute(sql).fetchall()
    finally:
        conn.close()


def _start(monkeypatch, path):
    monkeypatch.setattr(user_db, "_USER_DB_PATHS", [path])
    user_db.init_user_db()


def _columns(path):
    return {
        table: _rows(path, f"SELECT name, type FROM pragma_table_info('{table}') ORDER BY cid")
        for table in ("users", "user_collection", "sessions", "sign_ins")
    }


def test_upgrade_keeps_accounts_and_collections(old_db, monkeypatch):
    collection = _rows(old_db, "SELECT * FROM user_collection ORDER BY release_id")
    _start(monkeypatch, old_db)
    _start(monkeypatch, old_db)  # every later start runs it again

    assert _rows(old_db, "SELECT id, discogs_username, avatar_url, synced_at, discogs_access FROM users ORDER BY id") == [
        (7, "digger", "https://img.example/a.jpg", "2026-01-02", None),
        (9, "crate_owner", None, None, None),
    ]
    assert _rows(old_db, "SELECT * FROM user_collection ORDER BY release_id") == collection


def test_upgrade_keeps_only_the_current_columns(old_db, monkeypatch):
    assert b"old-value-a" in old_db.read_bytes()
    _start(monkeypatch, old_db)
    left = b"".join(p.read_bytes() for p in old_db.parent.glob(old_db.name + "*"))
    assert b"digger" in left
    assert b"old-value" not in left


def test_new_and_upgraded_databases_have_the_same_columns(old_db, tmp_path, monkeypatch):
    new_db = tmp_path / "new_users.db"
    for path in (old_db, new_db):
        _start(monkeypatch, path)
    assert _columns(old_db) == _columns(new_db)
    assert all(_columns(new_db).values())


def test_an_upgraded_account_starts_again(old_db, monkeypatch, discogs, new_browser):
    """It has a name and no Discogs number: nothing says that it is the same person."""
    _start(monkeypatch, old_db)
    browser = new_browser()
    for name in ("world_session", "__Host-world_session"):
        browser.cookies.set(name, "old-value-c")
    assert browser.me["authenticated"] is False
    browser.cookies.clear()
    browser.sign_in(discogs, "digger")
    assert browser.me["user"]["discogs_username"] == "digger"
    assert _rows(old_db, "SELECT id, discogs_username FROM users ORDER BY id") == [
        (9, "crate_owner"), (10, "digger")]
    assert _rows(old_db, "SELECT COUNT(*) FROM user_collection") == [(0,)]
    assert browser.get("/api/wantlist/ids").json() == {"ids": []}


def test_a_shape_of_this_year_is_upgraded_too(tmp_path, monkeypatch):
    """The first shape with a version number, before accounts had a Discogs number."""
    path = tmp_path / "users.db"
    conn = sqlite3.connect(path)
    conn.executescript("""
        CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, discogs_username TEXT UNIQUE,
                            avatar_url TEXT, synced_at DATETIME, discogs_access TEXT);
        INSERT INTO users VALUES (4, 'digger', NULL, NULL, 'sealed');
        PRAGMA user_version = 1;
    """)
    conn.close()
    _start(monkeypatch, path)
    assert _rows(path, "SELECT id, discogs_username, discogs_user_id, discogs_access FROM users") == [
        (4, "digger", None, None)]
    new = tmp_path / "new_users.db"
    _start(monkeypatch, new)
    assert _columns(path) == _columns(new)


def test_the_databases_can_live_outside_the_project(tmp_path):
    show = ("from packages.api import artwork, db, user_db; "
            "print(user_db._get_user_db_path(), artwork._cache_path(), db.DB_PATHS[0], sep='\\n')")

    def paths(**settings):
        environment = {"PATH": "/usr/bin:/bin", "HOME": str(Path.home()), **settings}
        done = subprocess.run([sys.executable, "-c", show], cwd=ROOT, env=environment,
                              capture_output=True, text=True, timeout=120)
        assert done.returncode == 0, done.stderr
        return done.stdout.splitlines()

    names = ["discoworld_users.db", "artwork_cache.db", "discoworld.db"]
    assert paths() == [str(ROOT / "data" / name) for name in names]
    assert paths(DISCOWORLD_DATA=str(tmp_path)) == [str(tmp_path / name) for name in names]
    assert paths(DISCOWORLD_DATA=str(tmp_path), DISCOWORLD_DB="/a/releases.db",
                 DISCOWORLD_USERS_DB=str(tmp_path / "b.db")) == [
        str(tmp_path / "b.db"), str(tmp_path / "artwork_cache.db"), "/a/releases.db"]


def test_two_workers_starting_together(old_db):
    start = ("import sys; from pathlib import Path; from packages.api import user_db; "
             "user_db._USER_DB_PATHS = [Path(sys.argv[1])]; user_db.init_user_db()")
    workers = [
        subprocess.Popen([sys.executable, "-c", start, str(old_db)], cwd=ROOT,
                         stderr=subprocess.PIPE, text=True)
        for _ in range(4)
    ]
    for worker in workers:
        _, errors = worker.communicate(timeout=120)
        assert worker.returncode == 0, errors
    assert _rows(old_db, "SELECT COUNT(*) FROM users") == [(2,)]
