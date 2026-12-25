"""Crate neighbors API — collaborative filtering recommendations.

Serves "crate neighbors" (releases commonly found in same vinyl collections).
"""

import sqlite3
from contextlib import contextmanager
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import settings
from ..db import get_db
from ..inputs import ReleaseId
from ..limits import limited


def _not_switched_off() -> None:
    """The data comes from Discogs collections: it goes with the Discogs account."""
    if settings.sign_in_switched_off():
        raise HTTPException(404, "Not found")


router = APIRouter(
    tags=["crate-neighbors"], dependencies=[Depends(_not_switched_off), Depends(limited("catalogue"))]
)

# ---------------------------------------------------------------------------
# CF database connection
# ---------------------------------------------------------------------------

_CF_DB_PATHS = [
    Path(__file__).resolve().parent.parent.parent.parent / "data" / "discoworld_cf.db",
]


def _get_cf_db_path() -> Path | None:
    for p in _CF_DB_PATHS:
        if p.exists():
            return p
    return None


@contextmanager
def get_cf_db():
    """Context manager for the collaborative filtering database."""
    path = _get_cf_db_path()
    if path is None:
        raise FileNotFoundError("CF database not found. Run collaborative_filter.py first.")
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.get("/api/crate-neighbors/{release_id}")
def get_crate_neighbors(
    release_id: ReleaseId,
    limit: int = Query(20, ge=1, le=50),
):
    """Get releases commonly found in the same vinyl collections.

    Uses pre-computed collaborative filtering (ALS matrix factorization)
    on crawled public Discogs collections.

    The release_id can be either an internal ID or a Discogs release ID.
    """
    try:
        # Resolve to internal ID if needed
        with get_db() as main_conn:
            release = main_conn.execute(
                "SELECT id, discogs_id, title, artist, label FROM releases WHERE id = ? OR discogs_id = ?",
                (release_id, release_id),
            ).fetchone()

        # Use discogs_id for CF lookup (crawler stores discogs IDs)
        lookup_id = release["discogs_id"] if release else release_id

    except FileNotFoundError:
        lookup_id = release_id
        release = None

    try:
        with get_cf_db() as cf_conn:
            rows = cf_conn.execute(
                """SELECT neighbor_id, score FROM cf_neighbors
                   WHERE release_id = ?
                   ORDER BY score DESC LIMIT ?""",
                (lookup_id, limit),
            ).fetchall()

            if not rows:
                return {
                    "release_id": release_id,
                    "release": dict(release) if release else None,
                    "crate_neighbors": [],
                    "message": "No crate neighbors found. This release may not be in enough collections.",
                }

            # Enrich with release metadata from main DB
            neighbor_ids = [r["neighbor_id"] for r in rows]
            scores = {r["neighbor_id"]: r["score"] for r in rows}

            enriched = []
            try:
                with get_db() as main_conn:
                    placeholders = ",".join("?" * len(neighbor_ids))
                    meta_rows = main_conn.execute(
                        f"""SELECT id, discogs_id, title, artist, label, year, styles, country
                            FROM releases WHERE discogs_id IN ({placeholders})""",
                        neighbor_ids,
                    ).fetchall()
                    meta_map = {r["discogs_id"]: dict(r) for r in meta_rows}
            except FileNotFoundError:
                meta_map = {}

            for nid in neighbor_ids:
                entry = meta_map.get(nid, {"discogs_id": nid})
                entry["cf_score"] = scores[nid]
                enriched.append(entry)

            return {
                "release_id": release_id,
                "release": dict(release) if release else None,
                "crate_neighbors": enriched,
            }

    except FileNotFoundError:
        raise HTTPException(
            503, "Collaborative filtering data not available."
        )
