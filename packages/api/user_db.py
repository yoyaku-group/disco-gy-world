"""User database — SQLite tables for visitors, their sessions and their records.

No token is stored as it is: a session or a pending sign-in is recognised by its
SHA-256, and the Discogs access of a visitor is encrypted (see crypto.py).
"""

import sqlite3
from contextlib import contextmanager
from pathlib import Path

from . import settings

_USER_DB_PATHS = [settings.database("discoworld_users.db", "DISCOWORLD_USERS_DB")]

# AUTOINCREMENT: the number of a deleted account is never given to a new one.
# An account is found by discogs_user_id; the name is what the visitor sees.
# synced_at, wants_synced_at and the table user_collection come from earlier
# versions: nothing reads them, the records are erased with their account.
_USERS = """
CREATE TABLE {name} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discogs_user_id INTEGER UNIQUE,
    discogs_username TEXT,
    avatar_url TEXT,
    synced_at DATETIME,
    wants_synced_at DATETIME,
    discogs_access TEXT
)
"""

_SCHEMA = _USERS.format(name="IF NOT EXISTS users") + """;
CREATE TABLE IF NOT EXISTS sessions (
    fingerprint TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at REAL NOT NULL,
    last_seen_at REAL NOT NULL,
    expires_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS sign_ins (
    fingerprint TEXT PRIMARY KEY,
    browser TEXT NOT NULL,
    request_secret TEXT NOT NULL,
    return_to TEXT NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS user_collection (
    user_id INTEGER REFERENCES users(id),
    release_id INTEGER,
    discogs_release_id INTEGER,
    rating INTEGER,
    date_added DATETIME,
    source TEXT DEFAULT 'collection',
    PRIMARY KEY (user_id, discogs_release_id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_collection_user ON user_collection(user_id);
CREATE INDEX IF NOT EXISTS idx_user_collection_source ON user_collection(user_id, source);
"""

# Kept in the file itself (PRAGMA user_version). 0 is every earlier shape.
_SHAPE = 2


def _get_user_db_path() -> Path:
    """Return the first writable DB path, creating the file if needed."""
    for path in _USER_DB_PATHS:
        if path.parent.exists():
            return path
    # Fallback: create in the first candidate's parent
    _USER_DB_PATHS[0].parent.mkdir(parents=True, exist_ok=True)
    return _USER_DB_PATHS[0]


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(_get_user_db_path(), timeout=30)
    # Overwrite what is deleted instead of only marking the space as free.
    conn.execute("PRAGMA secure_delete = ON")
    return conn


def _upgrade_users(conn: sqlite3.Connection) -> None:
    """Rebuild an earlier `users` table with the current columns, same accounts.

    They have no Discogs number yet: signing in replaces them (see
    sessions.open_account).
    """
    # Take the write lock before reading the columns: two workers starting
    # together would otherwise both see the old shape and both rebuild it.
    conn.execute("BEGIN IMMEDIATE")
    columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
    if columns and "discogs_user_id" not in columns:
        conn.execute(_USERS.format(name="users_new"))
        conn.execute(
            "INSERT INTO users_new (id, discogs_username, avatar_url, synced_at) "
            "SELECT id, discogs_username, avatar_url, synced_at FROM users"
        )
        conn.execute("DROP TABLE users")
        conn.execute("ALTER TABLE users_new RENAME TO users")
    conn.commit()


def forget_freed_space(conn: sqlite3.Connection) -> None:
    """Empty the write-ahead log, so that deleted rows are in no file any more."""
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")


def init_user_db() -> None:
    """Create the user tables, or bring an older database up to date."""
    conn = _connect()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        if conn.execute("PRAGMA user_version").fetchone()[0] < _SHAPE:
            _upgrade_users(conn)
            conn.execute("VACUUM")  # rewrite the file after the change of shape
            forget_freed_space(conn)
            conn.execute(f"PRAGMA user_version = {_SHAPE}")
        conn.executescript(_SCHEMA)
    finally:
        conn.close()


@contextmanager
def get_user_db():
    """Context manager for user SQLite connections."""
    conn = _connect()
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    try:
        yield conn
    finally:
        conn.close()
