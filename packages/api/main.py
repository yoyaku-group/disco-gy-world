"""DiscoWorld API — genre data, search, and stats."""

import asyncio
import logging
import sqlite3
from contextlib import asynccontextmanager
from typing import Optional

from anyio import to_thread
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import map_data, settings
from .db import db_available
from .inputs import Slug
from .limits import THREADS, TURNS, limited
from .logs import keep_logs_short
from .routes.world import router as world_router
from .routes.world import scans as edition_scans_router
from .routes.artists import router as artists_router
from .routes.auth import router as auth_router
from .routes.cities import router as cities_router
from .routes.labels import router as labels_router
from .routes.recommendations import router as recommendations_router
from .routes.releases import router as releases_router
from .pictures import router as pictures_router
from .routes.search import router as search_router
from .routes.search import _names_db, init_search_genres
from .routes.shops import router as shops_router
from .pages import init_pages, router as pages_router
from .pulse import router as pulse_router
from .shop import router as shop_router, search_records
from .shop.models import SearchResult
from .shop.text import genre_matches, genre_score
from .user_db import init_user_db

# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------

_world = map_data.current()
_genres = list(_world.listed.values())

# Initialize search module with genre data
init_search_genres(_genres, _world.listed)

# Plain pages
init_pages(_world)

# Initialize user database tables
init_user_db()

keep_logs_short()

# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

DEV = settings.dev_mode()


def prepare_search() -> None:
    """Copy the names of the release table now, up to nine seconds on a cold disk: the
    first visitor to search after a start would wait for it, or be told to come back.
    """
    try:
        if db_available():
            with TURNS["search"].turn("start"):
                _names_db()
    except (HTTPException, OSError, sqlite3.Error) as exc:  # the first search tries again
        logging.getLogger(__name__).warning("search: names not copied yet (%s)", type(exc).__name__)


@asynccontextmanager
async def lifespan(_app):
    """Forty threads by default, too few beside those that wait for a turn."""
    to_thread.current_default_thread_limiter().total_tokens = THREADS
    names = asyncio.create_task(to_thread.run_sync(prepare_search))
    yield
    await names


app = FastAPI(
    lifespan=lifespan,
    title="DiscoWorld API",
    version="0.1.0",
    docs_url="/api/docs" if DEV else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if DEV else None,
)

# No app-wide cross-origin middleware in production. Only the two public,
# reviewed artwork GETs opt into the record studio in routes/world.py.
if DEV:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.DEV_ORIGINS),
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_credentials=True,
    )


@app.exception_handler(RequestValidationError)
def invalid_request(_request, _error):
    """The default answer repeats what was sent; this one does not."""
    return JSONResponse({"detail": "Invalid request."}, status_code=422)


# SQLite-backed routes (releases, recommendations, auth)
app.include_router(world_router)
app.include_router(edition_scans_router)
app.include_router(artists_router)
app.include_router(auth_router)
app.include_router(cities_router)
app.include_router(labels_router)
app.include_router(recommendations_router)
app.include_router(releases_router)
app.include_router(pictures_router)
app.include_router(search_router)
app.include_router(shops_router)
app.include_router(shop_router)
app.include_router(pages_router)
app.include_router(pulse_router)

# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health():
    # `releases` names the source behind every DB-backed route: "corpus" (the
    # full offline build), "map" (the records of the map), or "none".
    # Health used to report only the genre count, which is served from
    # the map files and is therefore green even when every DB route is 503 — which
    # is exactly what happened, unnoticed, since launch.
    from .db import db_source

    return {"status": "ok", "genres": len(_genres), "releases": db_source()}


@app.get("/api/genres")
def list_genres():
    """Return all genres (without tracks for lighter payload)."""
    return {
        "meta": _world.meta,
        "genres": _genres,
    }


@app.get("/api/genres/{slug}")
def get_genre(slug: Slug):
    """Return a single genre with its tracks. An old slug gives the genre of today."""
    slug = _world.now(slug)
    genre = _world.listed.get(slug)
    if genre is None:
        raise HTTPException(status_code=404, detail="Genre not found")

    return {**genre, "tracks": _world.records.get(slug, [])}


MOST_RECORDS = 50


@app.get("/api/search", response_model=SearchResult, dependencies=[Depends(limited("search"))])
def search_genres(q: Optional[str] = Query(None, min_length=1, max_length=100)):
    """Search genres by name, scene, or aka, best match first, and records in stock."""
    if not q:
        raise HTTPException(status_code=400, detail="Query parameter 'q' is required")

    results = [g for g in _genres if genre_matches(q, g)]
    results.sort(key=lambda g: genre_score(q, g), reverse=True)

    records = search_records(q, MOST_RECORDS + 1)
    return {
        "query": q, "count": len(results), "genres": results,
        "records": records[:MOST_RECORDS], "more_records": len(records) > MOST_RECORDS,
    }


@app.get("/api/stats")
def stats():
    """Return meta stats about the dataset."""
    scenes = sorted({g["scene"] for g in _genres})

    return {**_world.meta, "sceneCount": len(scenes), "scenes": scenes}
