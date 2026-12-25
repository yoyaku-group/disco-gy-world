"""Personal recommendation engine — Phase 2 of DiscoWorld discovery.

Uses Phase 0 content-based neighbors + the signed-in visitor's Discogs
collection to generate personalized recommendations.
"""

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import library
from ..db import get_db, select_in
from ..limits import count
from ..sessions import OPEN_AND_PRIVATE, Visitor, signed_in

router = APIRouter(
    prefix="/api/recommendations", tags=["personal"], dependencies=OPEN_AND_PRIVATE
)


@router.get("/personal")
def personal_recommendations(
    limit: int = Query(50, ge=1, le=100), visitor: Visitor = Depends(signed_in)
):
    """Personalized recommendations based on the visitor's Discogs collection.

    Algorithm:
    1. Read the collection and wantlist from Discogs (kept for an hour)
    2. Match collection releases to our DB via discogs_id
    3. For each matched release, look up pre-computed neighbors (release_neighbors)
    4. Aggregate neighbor scores across all owned releases, weighted by rating
    5. Exclude releases already in collection or wantlist
    6. Sort by aggregate score descending, return top N
    """
    count("personal", f"user {visitor.id}")
    library.read_from_discogs(visitor)

    ratings, wanted = {}, set()
    for record in library.records(visitor.id):
        if record["source"] == "collection":
            ratings[record["discogs_release_id"]] = record["rating"] or 0
        else:
            wanted.add(record["discogs_release_id"])

    try:
        with get_db() as conn:
            internal = {
                row["discogs_id"]: row["id"]
                for row in select_in(
                    conn, "SELECT id, discogs_id FROM releases WHERE discogs_id IN ({})",
                    [*ratings, *wanted],
                )
            }
            weights = {
                internal[d]: max(rating, 1) for d, rating in ratings.items() if d in internal
            }
            excluded = set(internal.values())

            # Aggregate neighbor scores across all owned releases
            score_map: dict[int, float] = {}
            source_count: dict[int, int] = {}
            for row in select_in(
                conn,
                "SELECT release_id, neighbor_id, score FROM release_neighbors WHERE release_id IN ({})",
                list(weights),
            ):
                nid = row["neighbor_id"]
                if nid in excluded:
                    continue
                score_map[nid] = score_map.get(nid, 0) + row["score"] * weights[row["release_id"]]
                source_count[nid] = source_count.get(nid, 0) + 1

            ranked = sorted(score_map.items(), key=lambda x: x[1], reverse=True)[:limit]
            releases = {
                row["id"]: dict(row)
                for row in select_in(
                    conn, "SELECT * FROM releases WHERE id IN ({})", [nid for nid, _ in ranked]
                )
            }
    except FileNotFoundError:
        raise HTTPException(503, "Database not available.")

    answer = {
        "username": visitor.username,
        "collection_matched": len(weights),
        "wantlist_matched": len([d for d in wanted if d in internal]),
        "recommendations": [
            {
                **releases[nid],
                "score": round(score, 4),
                "recommended_from": source_count[nid],
            }
            for nid, score in ranked
            if nid in releases
        ],
    }
    if not ratings:
        answer["message"] = "No releases found in your Discogs collection."
    elif not weights:
        answer["message"] = (
            "No collection releases matched our database. "
            "We currently index vinyl electronic releases only."
        )
    return answer
