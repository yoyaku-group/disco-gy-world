"""Artwork endpoint — cover art for releases, by Discogs release id."""

import math

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..artwork import resolve
from ..limits import limited, too_many, visitor_address

router = APIRouter(prefix="/api/artwork", tags=["artwork"])

# One panel shows ten rows. The cap is above that so a single view is always one
# request, and low enough that a crafted URL cannot fan out into a rate-limit
# burn on a cold cache.
MAX_IDS = 25


@router.get("", dependencies=[Depends(limited("artwork"))])
def artwork_batch(
    request: Request,
    ids: str = Query(..., max_length=400, description="Comma-separated Discogs release ids"),
    cached_only: bool = Query(False, description="Skip the Discogs call; return only what is cached"),
):
    """Resolve artwork for up to 25 release ids in one call.

    Batched deliberately: the browser asks once per panel rather than once per
    row, which keeps the server in control of how much of the 60 req/min Discogs
    budget a render can spend. A cover that is not in our cache counts against
    the visitor's share. When some covers are left for later, `retry_after` says
    in how many seconds to ask again.
    """
    parsed: list[int] = []
    for raw in ids.split(","):
        raw = raw.strip()
        if not raw:
            continue
        # Skip junk rather than 400 — one bad id in a list should not cost
        # the caller the other twenty-four covers.
        if raw.isascii() and raw.isdigit() and 0 < int(raw) < 2**31:
            parsed.append(int(raw))

    if not parsed:
        raise HTTPException(400, "No valid release ids.")
    if len(parsed) > MAX_IDS:
        raise HTTPException(400, f"Too many ids (max {MAX_IDS}).")

    # Preserve caller order, drop duplicates.
    seen: set[int] = set()
    ordered = [i for i in parsed if not (i in seen or seen.add(i))]

    resolved, problem = resolve(ordered, None if cached_only else visitor_address(request))
    if problem and not resolved:
        if problem.status == 429:
            raise too_many(problem.retry_after or 60)
        raise HTTPException(502, "Discogs does not answer. Please try again later.")
    answer = {
        "artwork": {str(rid): resolved[rid] for rid in ordered if rid in resolved},
        "requested": len(ordered),
        "resolved": len(resolved),
    }
    if problem and problem.retry_after:
        answer["retry_after"] = math.ceil(problem.retry_after)
    return answer
