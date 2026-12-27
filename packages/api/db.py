"""SQLite connection helper for DiscoWorld API.

Two sources, one interface. Callers always get a `sqlite3.Connection` with
`row_factory = sqlite3.Row`, so every route's SQL stays byte-identical whichever
source is live.

1. `data/discoworld.db` — the full corpus, built offline by
   `packages/pipeline/build_db.py` from a Discogs monthly dump. Used when present.

2. An in-memory database holding the records chosen for the map (genres.json),
   used when the corpus file is absent, so that the release routes still answer.

The database holds releases only. Genres and their links are read from the map
files (map_data.py), and the styles of a release lead to genres through
shop/style_map.json.
"""

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from fastapi import Request

from . import map_data, settings
from .limits import count, turn, visitor_address
from .shop import styles as style_map

_ROOT = Path(__file__).resolve().parent.parent.parent

DB_PATHS = [settings.database("discoworld.db", "DISCOWORLD_DB")]

_SCHEMA_PATH = _ROOT / "packages" / "pipeline" / "db_schema.sql"

# Schema is inlined because packages/pipeline is not deployed — the server has
# only packages/api and packages/web. db_schema.sql is read in preference when a
# checkout has it; keep the two in sync.
_SCHEMA_FALLBACK = """
CREATE TABLE IF NOT EXISTS style_cooccurrence (
    style_a TEXT NOT NULL, style_b TEXT NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY (style_a, style_b)
);
CREATE TABLE IF NOT EXISTS releases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discogs_id INTEGER UNIQUE,
    title TEXT NOT NULL,
    artist TEXT, label TEXT, catno TEXT, country TEXT,
    year INTEGER, format TEXT, styles TEXT, youtube_url TEXT
);
-- `score` is a similarity (sorted DESC), not a distance — see db_schema.sql.
CREATE TABLE IF NOT EXISTS release_neighbors (
    release_id INTEGER NOT NULL, neighbor_id INTEGER NOT NULL, score REAL NOT NULL,
    PRIMARY KEY (release_id, neighbor_id)
);
CREATE INDEX IF NOT EXISTS idx_releases_year ON releases(year);
CREATE INDEX IF NOT EXISTS idx_releases_artist ON releases(artist);
CREATE INDEX IF NOT EXISTS idx_releases_label ON releases(label);
"""

# Built once per process, then shared. `check_same_thread=False` because uvicorn
# serves requests from a threadpool and this connection is read-only after
# hydration — no writer, so no cross-thread write hazard.
_memory_conn: sqlite3.Connection | None = None
_memory_failed = False


def get_db_path() -> Path | None:
    """Return the first usable corpus database path, or None.

    A file with zero releases does not count. `build_db.py` creates the schema
    and populates genres before it ingests releases, so an interrupted or
    genres-only build leaves a valid-looking 124 KB database with an empty
    `releases` table — which would shadow the fallback and make local
    development strictly worse than production. Presence is not readiness.

    The probe asks "is there a row", not "how many" — `SELECT 1 ... LIMIT 1`
    rather than `COUNT(*)`. Both answer the readiness question; only one is
    O(1). SQLite has no stored row count, so the count scans the whole table:
    29 ms on the 954,703-row corpus, paid twice per request (`db_available()`
    then `get_db()`), and growing with every rebuild. It was free on the
    5,000-row preview, which is why it survived.
    """
    for path in DB_PATHS:
        if not path.exists():
            continue
        try:
            probe = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
            try:
                has_rows = probe.execute("SELECT 1 FROM releases LIMIT 1").fetchone()
            finally:
                probe.close()
        except sqlite3.Error:
            continue
        if has_rows:
            return path
    return None


def _map_records() -> list[tuple]:
    """(record, name of its genre) for the records chosen for the map."""
    try:
        world = map_data.current()
    except FileNotFoundError:
        return []
    return [(record, world.genres[slug].name)
            for slug, records in world.records.items() for record in records]


def genres_of_release(styles: list) -> list[str]:
    """Genre slugs of the map for the styles of a release."""
    found = style_map.genres_of(styles)
    if found:
        return found
    # A genre whose name is no style of the shop: the records of the map carry that name.
    return [slug for slug, genre in map_data.current().genres.items() if genre.name in styles]


def _build_memory_db() -> sqlite3.Connection | None:
    records = _map_records()
    if not records:
        return None

    conn = sqlite3.connect(":memory:", check_same_thread=False)
    conn.row_factory = sqlite3.Row
    schema = _SCHEMA_PATH.read_text() if _SCHEMA_PATH.exists() else _SCHEMA_FALLBACK
    conn.executescript(schema)
    # A record of the map has no Discogs styles: the genre that chose it stands for them.
    conn.executemany(
        "INSERT OR IGNORE INTO releases (discogs_id, title, artist, label, year, styles, youtube_url) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        [(r["discogsId"], r["title"], r["artist"], r["label"], r["year"], json.dumps([genre]),
          f"https://www.youtube.com/watch?v={r['video']}" if r["video"] else None)
         for r, genre in records],
    )
    conn.commit()
    return conn


def _memory_db() -> sqlite3.Connection | None:
    """Build the in-memory fallback once; None if its inputs are missing too."""
    global _memory_conn, _memory_failed
    if _memory_conn is not None:
        return _memory_conn
    if _memory_failed:
        return None
    try:
        _memory_conn = _build_memory_db()
    except Exception:
        _memory_conn = None
    if _memory_conn is None:
        _memory_failed = True
    return _memory_conn


@contextmanager
def get_db():
    """Yield a read connection. Raises FileNotFoundError if no source at all."""
    db_path = get_db_path()
    if db_path is not None:
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
        finally:
            conn.close()
        return

    conn = _memory_db()
    if conn is None:
        raise FileNotFoundError(
            "No DiscoWorld corpus and no map to fall back to. "
            "Run packages/pipeline/build_db.py, or deploy the map."
        )
    # Process-lifetime connection — do not close it on the way out.
    yield conn


def db_available() -> bool:
    """True when a route can query something, corpus or fallback."""
    return get_db_path() is not None or _memory_db() is not None


def db_source() -> str:
    """Which source is live: 'corpus', 'map', or 'none'. For /api/health."""
    if get_db_path() is not None:
        return "corpus"
    return "map" if _memory_db() is not None else "none"


def like(text: str) -> str:
    """`text` as plain characters in a pattern. The SQL says LIKE ? ESCAPE '!'."""
    return text.replace("!", "!!").replace("%", "!%").replace("_", "!_")


# A part of a name that this many releases carry is met soon while reading them by year.
OFTEN = 10_000


@contextmanager
def releases_of(request: Request, column: str, name: str):
    """(connection, SQL condition, value) for the releases of an artist or a label.

    The exact name first: it is what the site sends, `artist = ?` uses an index and
    returns in 2 ms. The shop also sells artists this table does not know, one in eight,
    and those names are looked for inside the others. No index answers `artist LIKE
    '%name%'`: the index holds the names alone, so read them there, then fetch the
    releases of those found, a tenth of a second each. Only a part that very many names
    share is quicker by year.
    """
    with get_db() as conn:
        if conn.execute(f"SELECT 1 FROM releases WHERE {column} = ? LIMIT 1", (name,)).fetchone():
            with turn("catalogue", request):
                yield conn, f"{column} = ?", name
        else:
            part, inside = f"%{like(name)}%", f"{column} LIKE ? ESCAPE '!'"
            with whole_table(request):
                found = conn.execute(
                    f"SELECT COUNT(*) FROM (SELECT 1 FROM releases WHERE {inside} LIMIT {OFTEN})",
                    (part,),
                ).fetchone()[0]
                if found < OFTEN:
                    inside = f"{column} IN (SELECT DISTINCT {column} FROM releases WHERE {inside})"
                yield conn, inside, part


@contextmanager
def whole_table(request: Request):
    """Around a question that no index answers: it reads every name, or every release."""
    count("whole_table", visitor_address(request))
    with turn("whole_table", request):
        yield
