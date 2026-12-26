"""Label endpoints — releases by label, genres where a label is present."""

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .. import map_data
from ..db import db_available, genres_of_release, releases_of
from ..inputs import Name, Offset
from ..limits import limited

router = APIRouter(
    prefix="/api/labels", tags=["labels"], dependencies=[Depends(limited("catalogue"))]
)


@router.get("/{name}/releases")
def label_releases(
    request: Request,
    name: Name,
    limit: int = Query(50, ge=1, le=200),
    offset: Offset = 0,
):
    """All releases of a label: this exact name, or else the names that contain it."""
    if not db_available():
        raise HTTPException(503, "Database not available.")

    with releases_of(request, "label", name) as (conn, condition, value):
        total = conn.execute(
            f"SELECT COUNT(*) FROM releases WHERE {condition}", (value,)
        ).fetchone()[0]

        rows = conn.execute(
            f"SELECT * FROM releases WHERE {condition} ORDER BY year DESC LIMIT ? OFFSET ?",
            (value, limit, offset),
        ).fetchall()

        return {
            "label": name,
            "releases": [dict(r) for r in rows],
            "total": total,
            "limit": limit,
            "offset": offset,
        }


@router.get("/{name}/genres")
def label_genres(request: Request, name: Name):
    """Genres of the map where this label has releases."""
    if not db_available():
        raise HTTPException(503, "Database not available.")

    with releases_of(request, "label", name) as (conn, condition, value):
        # Get distinct styles from this label's releases
        rows = conn.execute(
            f"SELECT DISTINCT styles FROM releases WHERE {condition}", (value,)
        ).fetchall()

        world = map_data.current()
        genres = set()
        for row in rows:
            try:
                styles = json.loads(row[0]) if row[0] else []
            except (json.JSONDecodeError, TypeError):
                continue
            genres.update((world.genres[slug].name, slug) for slug in genres_of_release(styles))

        # Year range and release count
        stats = conn.execute(
            f"SELECT COUNT(*), MIN(year), MAX(year) FROM releases WHERE {condition} AND year > 0",
            (value,),
        ).fetchone()

        return {
            "label": name,
            "genres": [{"name": g[0], "slug": g[1]} for g in sorted(genres)],
            "release_count": stats[0] if stats else 0,
            "year_min": stats[1] if stats else None,
            "year_max": stats[2] if stats else None,
        }
