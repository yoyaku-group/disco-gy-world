"""User collection routes — browse, wantlist, taste stats, for the visitor's own copy."""

import json
from collections import Counter
from typing import Literal

from fastapi import APIRouter, Depends, Query

from .. import library
from ..db import db_available, get_db, select_in
from ..inputs import Offset
from ..limits import count
from ..sessions import OPEN_AND_PRIVATE, Visitor, signed_in

router = APIRouter(prefix="/api/collection", tags=["collection"], dependencies=OPEN_AND_PRIVATE)

_DETAILS = ("title", "artist", "label", "year", "styles", "country")


def _own_records(visitor: Visitor, source: str | None = None) -> list[dict]:
    count("personal", f"user {visitor.id}")
    return library.records(visitor.id, source)


def _with_details(records: list[dict]) -> list[dict]:
    """Add title, artist… from the release database, None where it has no such release."""
    known = {}
    if db_available():
        with get_db() as conn:
            known = {
                row["discogs_id"]: row
                for row in select_in(
                    conn, "SELECT * FROM releases WHERE discogs_id IN ({})",
                    [r["discogs_release_id"] for r in records],
                )
            }
    return [
        {**r, **{name: known[r["discogs_release_id"]][name] if r["discogs_release_id"] in known else None
                 for name in _DETAILS}}
        for r in records
    ]


# ---------------------------------------------------------------------------
# Browse
# ---------------------------------------------------------------------------


def _page(records: list[dict], limit: int, offset: int) -> dict:
    return {
        "total": len(records),
        "limit": limit,
        "offset": offset,
        "releases": _with_details(records[offset: offset + limit]),
    }


@router.get("")
def get_collection(
    source: Literal["collection", "wantlist"] = "collection",
    limit: int = Query(50, ge=1, le=500),
    offset: Offset = 0,
    visitor: Visitor = Depends(signed_in),
):
    """Return the visitor's records from our copy."""
    return _page(_own_records(visitor, source), limit, offset)


@router.get("/wantlist")
def get_wantlist(
    limit: int = Query(50, ge=1, le=500),
    offset: Offset = 0,
    visitor: Visitor = Depends(signed_in),
):
    """Return the visitor's wantlist from our copy."""
    return _page(_own_records(visitor, "wantlist"), limit, offset)


# ---------------------------------------------------------------------------
# Stats — taste profile
# ---------------------------------------------------------------------------


@router.get("/stats")
def collection_stats(visitor: Visitor = Depends(signed_in)):
    """Taste profile stats: genre distribution, decade spread, rarity score, top labels."""
    rows = _with_details(_own_records(visitor))

    if not rows:
        return {
            "total_items": 0,
            "collection_count": 0,
            "wantlist_count": 0,
            "genre_distribution": {},
            "decade_distribution": {},
            "top_labels": [],
            "top_countries": [],
            "average_rating": 0,
            "rarity_score": 0,
        }

    style_counter: Counter = Counter()
    decade_counter: Counter = Counter()
    label_counter: Counter = Counter()
    country_counter: Counter = Counter()
    ratings: list[int] = []
    collection_count = 0
    wantlist_count = 0
    matched_in_db = 0

    for row in rows:
        if row["source"] == "collection":
            collection_count += 1
        else:
            wantlist_count += 1

        if row["rating"] and row["rating"] > 0:
            ratings.append(row["rating"])

        # Parse styles (JSON array stored as text)
        if row["styles"]:
            matched_in_db += 1
            try:
                styles = json.loads(row["styles"]) if isinstance(row["styles"], str) else []
            except (json.JSONDecodeError, TypeError):
                styles = [s.strip() for s in str(row["styles"]).split(",") if s.strip()]
            for style in styles:
                style_counter[style] += 1

        if row["year"]:
            decade = (row["year"] // 10) * 10
            decade_counter[f"{decade}s"] += 1

        if row["label"]:
            label_counter[row["label"]] += 1

        if row["country"]:
            country_counter[row["country"]] += 1

    total = len(rows)
    avg_rating = round(sum(ratings) / len(ratings), 2) if ratings else 0

    # Rarity score: % of collection NOT matched in our DB (= obscure releases)
    rarity_score = round((1 - matched_in_db / total) * 100, 1) if total > 0 else 0

    return {
        "total_items": total,
        "collection_count": collection_count,
        "wantlist_count": wantlist_count,
        "genre_distribution": dict(style_counter.most_common(30)),
        "decade_distribution": dict(sorted(decade_counter.items())),
        "top_labels": [{"name": k, "count": v} for k, v in label_counter.most_common(20)],
        "top_countries": [{"name": k, "count": v} for k, v in country_counter.most_common(15)],
        "average_rating": avg_rating,
        "rarity_score": rarity_score,
    }
