"""Unified search endpoint -- genres, artists, labels with fuzzy matching."""

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..db import db_available, get_db, get_db_path, like
from ..limits import limited, turn
from ..shop.text import genre_score

router = APIRouter(prefix="/api", tags=["search"])

# In-memory genre data (set by main.py on startup)
_genres: list = []
_genres_by_slug: dict = {}


def init_search_genres(genres: list, genres_by_slug: dict) -> None:
    """Called from main.py with the genres of the map."""
    global _genres, _genres_by_slug
    _genres = genres
    _genres_by_slug = genres_by_slug


def _fuzzy_score(query: str, text: str) -> float:
    """Simple fuzzy scoring: exact > starts-with > contains > trigram overlap."""
    q = query.lower()
    t = text.lower()

    if q == t:
        return 100.0
    if t.startswith(q):
        return 80.0 + (len(q) / max(len(t), 1)) * 10
    if q in t:
        return 50.0 + (len(q) / max(len(t), 1)) * 20

    # Trigram overlap for typo tolerance
    q_tri = {q[i:i+3] for i in range(len(q) - 2)} if len(q) >= 3 else {q}
    t_tri = {t[i:i+3] for i in range(len(t) - 2)} if len(t) >= 3 else {t}
    if not q_tri:
        return 0.0
    overlap = len(q_tri & t_tri) / len(q_tri)
    return overlap * 40 if overlap > 0.3 else 0.0


def _search_genres(query: str, limit: int) -> list:
    """Search the genres of the map."""
    results = []
    for g in _genres:
        best_score = genre_score(query, g)
        if best_score > 0:
            results.append({
                "name": g["name"],
                "slug": g["slug"],
                "scene": g.get("scene", ""),
                "color": g.get("color", "#ffffff"),
                "x": g.get("x", 0),
                "y": g.get("y", 0),
                "z": g.get("z", 0),
                "size": g.get("size", 1),
                "score": round(best_score, 1),
            })

    results.sort(key=lambda r: r["score"], reverse=True)
    return results[:limit]


# The names of artists and labels with their number of releases, copied once from
# the release table: counting them there took 145 ms of work for each pause in
# typing, on 954,703 rows. The copy takes 8 MB and 25 ms.
_names: sqlite3.Connection | None = None
_names_of: tuple | None = None


def _names_db() -> sqlite3.Connection:
    global _names, _names_of
    path = get_db_path()
    source = (path, path.stat().st_mtime_ns) if path else None
    if _names is None or source != _names_of:
        copy = sqlite3.connect(":memory:", check_same_thread=False)
        copy.row_factory = sqlite3.Row
        with get_db() as conn:
            for kind in ("artist", "label"):
                copy.execute(f"CREATE TABLE {kind} (name TEXT, release_count INTEGER)")
                copy.executemany(f"INSERT INTO {kind} VALUES (?, ?)", conn.execute(
                    f"SELECT {kind}, COUNT(*) FROM releases WHERE {kind} != '' GROUP BY {kind}"
                ))
        copy.commit()
        _names, _names_of = copy, source
    return _names


def _search_names(kind: str, query: str, limit: int) -> list:
    """Artists or labels whose name contains the query, those that begin with it first."""
    rows = _names_db().execute(
        f"""
        SELECT name, release_count
        FROM {kind}
        WHERE name LIKE ? ESCAPE '!'
        ORDER BY
            CASE
                WHEN LOWER(name) = LOWER(?) THEN 0
                WHEN LOWER(name) LIKE LOWER(? || '%') ESCAPE '!' THEN 1
                ELSE 2
            END,
            release_count DESC
        LIMIT ?
        """,
        (f"%{like(query)}%", query, like(query), limit * 3),
    ).fetchall()

    results = []
    for row in rows:
        score = _fuzzy_score(query, row["name"])
        if score > 0:
            results.append({
                "name": row["name"],
                "release_count": row["release_count"],
                "score": round(score, 1),
            })

    results.sort(key=lambda r: (r["score"], r["release_count"]), reverse=True)
    return results[:limit]


@router.get("/search/unified", dependencies=[Depends(limited("search"))])
def unified_search(
    request: Request,
    q: Optional[str] = Query(None, min_length=1, max_length=100),
    limit: int = Query(8, ge=1, le=50),
):
    """Fuzzy search across genres, artists, and labels. Returns grouped results."""
    if not q:
        raise HTTPException(status_code=400, detail="Query parameter 'q' is required")

    q_clean = q.strip()
    if len(q_clean) < 1:
        return {"query": q, "genres": [], "artists": [], "labels": []}

    genres = _search_genres(q_clean, limit)
    artists, labels = [], []
    if db_available():
        with turn("search", request):  # one at a time: they share the connection
            artists = _search_names("artist", q_clean, limit)
            labels = _search_names("label", q_clean, limit)

    return {
        "query": q,
        "genres": genres,
        "artists": artists,
        "labels": labels,
    }
