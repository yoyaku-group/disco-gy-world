"""How many releases each genre has in our copy of the Discogs monthly data (CC0).

The database is too large for the repository, so what was counted is kept in
reference/release_counts.json. A build without the database uses that file.
"""

import json
import sqlite3
from pathlib import Path
from urllib.parse import quote

STORE = "release_counts.json"


class CountsMissing(Exception):
    """No database, and the kept counts do not cover every genre."""


def _releases_only(action: int, table: str | None, *_) -> int:
    """The database also holds tables made from the map of version 1. They must not be read."""
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_FUNCTION):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_OK if action == sqlite3.SQLITE_READ and table == "releases" else sqlite3.SQLITE_DENY


def open_releases(path: Path) -> sqlite3.Connection:
    """Read only: no lock, no side file, one table."""
    database = sqlite3.connect(f"file:{quote(str(Path(path).resolve()))}?mode=ro&immutable=1", uri=True)
    database.set_authorizer(_releases_only)
    return database


def count_releases(path: Path, genres: list) -> dict:
    """A release counts once for a genre when it carries a style that means this genre."""
    wanted = {}
    for genre in genres:
        for style in genre.styles:
            wanted.setdefault(style.casefold(), set()).add(genre.slug)
    found = {genre.slug: 0 for genre in genres}
    known, total = {}, 0
    database = open_releases(path)
    try:
        for styles, times in database.execute("SELECT styles, count(*) FROM releases GROUP BY styles"):
            total += times
            for slug in set().union(*(wanted.get(s.casefold(), ()) for s in json.loads(styles or "[]"))):
                found[slug] += times
            known.update((s.casefold(), s) for s in json.loads(styles or "[]"))
    finally:
        database.close()
    return {
        "note": "Written by packages/pipeline/world_map when the database of releases is there, never by hand.",
        "source": "Discogs monthly data (CC0)",
        "total": total,
        "unknown": sorted({s for g in genres for s in (*g.styles, *g.wide_styles) if s.casefold() not in known}),
        "genres": {g.slug: {"styles": list(g.styles), "releases": found[g.slug]}
                   for g in sorted(genres, key=lambda g: g.slug)},
    }


def kept_total(store: Path) -> int:
    """How many releases the kept counts come from."""
    return json.loads(store.read_text(encoding="utf-8"))["total"] if store.exists() else 0


def kept_counts(store: Path, genres: list) -> dict:
    try:
        counts = json.loads(store.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise CountsMissing(f"no database of releases, and no {store.name} from an earlier build. "
                            "Build once with --database FILE") from None
    lacking = [g.slug for g in genres if counts["genres"].get(g.slug, {}).get("styles") != list(g.styles)]
    if lacking:
        more = f" and {len(lacking) - 8} more" if len(lacking) > 8 else ""
        raise CountsMissing(f"{store.name} is older than the Discogs styles of {', '.join(lacking[:8])}{more}. "
                            "Build once with --database FILE")
    return counts
