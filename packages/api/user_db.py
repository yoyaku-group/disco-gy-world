"""User database — SQLite tables for auth, collection, wantlist."""

import sqlite3
from contextlib import contextmanager
from pathlib import Path

# User DB lives alongside the main data DB
_USER_DB_PATHS = [
    Path(__file__).resolve().parent.parent.parent / "data" / "discoworld_users.db",
]

_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    discogs_username TEXT UNIQUE,
    access_token TEXT,
    access_secret TEXT,
    avatar_url TEXT,
    synced_at DATETIME,
    session_token TEXT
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

CREATE INDEX IF NOT EXISTS idx_user_collection_user ON user_collection(user_id);
CREATE INDEX IF NOT EXISTS idx_user_collection_source ON user_collection(user_id, source);
"""


def _get_user_db_path() -> Path:
    """Return the first writable DB path, creating the file if needed."""
    for path in _USER_DB_PATHS:
        if path.parent.exists():
            return path
    # Fallback: create in the first candidate's parent
    _USER_DB_PATHS[0].parent.mkdir(parents=True, exist_ok=True)
    return _USER_DB_PATHS[0]


# Columns added to `users` after its first release. CREATE TABLE IF NOT EXISTS
# leaves an existing table alone, so an older database gets them here.
_ADDED_USER_COLUMNS = {
    "session_token": "TEXT",
}


def _upgrade_users(conn: sqlite3.Connection) -> None:
    """Add the columns an older `users` table lacks. Existing rows are kept."""
    # Take the write lock before reading the columns: two workers starting
    # together would otherwise both see the column missing and both add it.
    conn.execute("BEGIN IMMEDIATE")
    existing = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
    for name, sql_type in _ADDED_USER_COLUMNS.items():
        if name not in existing:
            conn.execute(f"ALTER TABLE users ADD COLUMN {name} {sql_type}")
    conn.commit()


def init_user_db() -> None:
    """Create the user tables, or bring an older database up to date."""
    db_path = _get_user_db_path()
    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(_SCHEMA)
        _upgrade_users(conn)
    finally:
        conn.close()


@contextmanager
def get_user_db():
    """Context manager for user SQLite connections."""
    db_path = _get_user_db_path()
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    try:
        yield conn
    finally:
        conn.close()
