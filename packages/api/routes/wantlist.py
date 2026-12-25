"""Wantlist routes — add/remove releases on the visitor's Discogs wantlist.

The heart button in the player talks to these endpoints. Discogs is the
source of truth; user_collection rows with source='wantlist' are a local
mirror kept in step so the UI can paint heart states without hitting the
Discogs API on every page load.
"""

from fastapi import APIRouter, Depends, HTTPException

from .. import discogs_client, library
from ..db import known_releases
from ..discogs_client import DiscogsError
from ..inputs import ReleaseId
from ..limits import count
from ..sessions import OPEN_AND_PRIVATE, Visitor, own_pages_only, signed_in

router = APIRouter(prefix="/api/wantlist", tags=["wantlist"], dependencies=OPEN_AND_PRIVATE)


def _changing(release_id: ReleaseId, visitor: Visitor = Depends(signed_in)) -> Visitor:
    """The visitor, for a change of one of our releases: it costs a call to Discogs."""
    count("wantlist", f"user {visitor.id}")
    if not known_releases([release_id]):
        raise HTTPException(404, "Release not found.")
    return visitor


@router.get("/ids")
def wantlist_ids(visitor: Visitor = Depends(signed_in)):
    """Return the Discogs release ids in the visitor's local wantlist mirror."""
    return {"ids": [r["discogs_release_id"] for r in library.records(visitor.id, "wantlist")]}


@router.put("/{release_id}", dependencies=[Depends(own_pages_only)])
def wantlist_add(release_id: ReleaseId, visitor: Visitor = Depends(_changing)):
    """Add a release to the visitor's Discogs wantlist + local mirror."""
    try:
        discogs_client.add_want(visitor.username, release_id, visitor.access())
    except DiscogsError as error:
        raise library.discogs_problem(error)
    library.add_want(visitor.id, release_id)
    return {"status": "added", "release_id": release_id}


@router.delete("/{release_id}", dependencies=[Depends(own_pages_only)])
def wantlist_remove(release_id: ReleaseId, visitor: Visitor = Depends(_changing)):
    """Remove a release from the visitor's Discogs wantlist + local mirror."""
    try:
        discogs_client.remove_want(visitor.username, release_id, visitor.access())
    except DiscogsError as error:
        # Already absent on Discogs — treat the removal as idempotent
        if error.status != 404:
            raise library.discogs_problem(error)
    library.remove_want(visitor.id, release_id)
    return {"status": "removed", "release_id": release_id}
