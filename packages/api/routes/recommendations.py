"""Recommendation endpoint — content-based release neighbors."""

from fastapi import APIRouter, Depends, HTTPException, Query

from ..db import get_db
from ..inputs import ReleaseId
from ..limits import limited

router = APIRouter(
    prefix="/api/recommendations", tags=["recommendations"],
    dependencies=[Depends(limited("catalogue"))],
)


@router.get("/personal", include_in_schema=False)
def not_served():
    """No longer served: answered as any unknown address, not read as a release id."""
    raise HTTPException(404, "Not Found")


@router.get("/{release_id}")
def get_recommendations(release_id: ReleaseId, limit: int = Query(10, ge=1, le=50)):
    """Get similar releases based on pre-computed content similarity."""
    try:
        with get_db() as conn:
            release = conn.execute(
                "SELECT * FROM releases WHERE id = ? OR discogs_id = ?",
                (release_id, release_id),
            ).fetchone()
            if not release:
                raise HTTPException(404, "Release not found")

            neighbors = conn.execute(
                "SELECT r.*, rn.score FROM release_neighbors rn "
                "JOIN releases r ON r.id = rn.neighbor_id "
                "WHERE rn.release_id = ? ORDER BY rn.score DESC LIMIT ?",
                (release["id"], limit),
            ).fetchall()

            return {
                "release": dict(release),
                "recommendations": [dict(n) for n in neighbors],
            }
    except FileNotFoundError:
        raise HTTPException(503, "Database not available.")
