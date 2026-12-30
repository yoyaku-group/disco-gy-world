"""Release search endpoint — filter by style, country, year, label, text."""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .. import map_data
from ..db import get_db, like, whole_table
from ..inputs import Offset, Text, Year
from ..limits import limited

# Derived from the same genre table as the full archive. Checked by test_world.
STYLES = json.loads(Path(__file__).with_name("release_styles.json").read_text(encoding="utf-8"))

router = APIRouter(
    prefix="/api/releases", tags=["releases"], dependencies=[Depends(limited("catalogue"))]
)


@router.get("")
def search_releases(
    request: Request,
    genre: Text = None,
    style: Text = None,
    country: Text = None,
    year_min: Year = None,
    year_max: Year = None,
    label: Text = None,
    q: Text = None,
    limit: int = Query(20, ge=1, le=100),
    offset: Offset = 0,
):
    """Search and filter releases from the Discogs dump. Not used by the site."""
    try:
        with get_db() as conn, whole_table(request):
            conditions = []
            params: list = []

            if genre:
                world = map_data.current()
                place = world.genres.get(world.now(genre))
                if not place:
                    return {"releases": [], "total": 0, "limit": limit, "offset": offset}
                names = STYLES.get(place.slug) or [place.name]
                names = sorted({json.dumps(name, ensure_ascii=escape)[1:-1] for name in names for escape in (True, False)})
                conditions.append("(" + " OR ".join("styles LIKE ? ESCAPE '!'" for _ in names) + ")")
                params.extend(f'%"{like(name)}"%' for name in names)
            if style:
                conditions.append("styles LIKE ? ESCAPE '!'")
                params.append(f'%"{like(style)}"%')
            if country:
                conditions.append("country = ?")
                params.append(country)
            if year_min:
                conditions.append("year >= ?")
                params.append(year_min)
            if year_max:
                conditions.append("year <= ?")
                params.append(year_max)
            if label:
                conditions.append("label LIKE ? ESCAPE '!'")
                params.append(f"%{like(label)}%")
            if q:
                conditions.append("(title LIKE ? ESCAPE '!' OR artist LIKE ? ESCAPE '!')")
                params.extend([f"%{like(q)}%"] * 2)

            where = " AND ".join(conditions) if conditions else "1=1"

            # Count total matches
            count_params = list(params)
            total = conn.execute(
                f"SELECT COUNT(*) FROM releases WHERE {where}", count_params
            ).fetchone()[0]

            # Fetch page
            query = f"SELECT * FROM releases WHERE {where} ORDER BY year DESC LIMIT ? OFFSET ?"
            params.extend([limit, offset])
            releases = conn.execute(query, params).fetchall()

            return {
                "releases": [dict(r) for r in releases],
                "total": total,
                "limit": limit,
                "offset": offset,
            }
    except FileNotFoundError:
        raise HTTPException(503, "Database not available.")
