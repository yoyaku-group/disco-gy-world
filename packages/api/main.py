"""DiscoWorld API — genre data, search, and stats."""

from contextlib import asynccontextmanager
from typing import Optional

from anyio import to_thread
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import map_data, settings
from .inputs import Slug
from .limits import THREADS, limited
from .logs import keep_logs_short
from .routes.artists import router as artists_router
from .routes.artwork import router as artwork_router
from .routes.auth import router as auth_router
from .routes.cities import router as cities_router
from .routes.collection import router as collection_router
from .routes.labels import router as labels_router
from .routes.personal_reco import router as personal_reco_router
from .routes.recommendations import router as recommendations_router
from .routes.releases import router as releases_router
from .routes.crate_neighbors import router as crate_neighbors_router
from .routes.search import router as search_router
from .routes.search import init_search_genres
from .routes.shops import router as shops_router
from .routes.taste_profile import router as taste_profile_router
from .routes.wantlist import router as wantlist_router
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


@asynccontextmanager
async def lifespan(_app):
    """Forty threads by default, too few beside those that wait for a turn."""
    to_thread.current_default_thread_limiter().total_tokens = THREADS
    yield


app = FastAPI(
    lifespan=lifespan,
    title="DiscoWorld API",
    version="0.1.0",
    docs_url="/api/docs" if DEV else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if DEV else None,
)

# Online, the site and the API share one origin: no other one is let in.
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


# SQLite-backed routes (releases, recommendations, auth, collection)
app.include_router(artists_router)
app.include_router(artwork_router)
app.include_router(auth_router)
app.include_router(cities_router)
app.include_router(collection_router)
app.include_router(labels_router)
app.include_router(personal_reco_router)
app.include_router(recommendations_router)
app.include_router(releases_router)
app.include_router(crate_neighbors_router)
app.include_router(search_router)
app.include_router(shops_router)
app.include_router(taste_profile_router)
app.include_router(wantlist_router)
app.include_router(shop_router)
app.include_router(pages_router)
app.include_router(pulse_router)

# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health():
    # `releases` names the source behind every DB-backed route: "corpus" (the
    # full offline build), "preview" (the 5k-release fallback), or "none".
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


@app.get("/api/search", response_model=SearchResult, dependencies=[Depends(limited("search"))])
def search_genres(q: Optional[str] = Query(None, min_length=1, max_length=100)):
    """Search genres by name, scene, or aka, best match first, and records in stock."""
    if not q:
        raise HTTPException(status_code=400, detail="Query parameter 'q' is required")

    results = [g for g in _genres if genre_matches(q, g)]
    results.sort(key=lambda g: genre_score(q, g), reverse=True)

    return {"query": q, "count": len(results), "genres": results, "records": search_records(q)}


@app.get("/api/stats")
def stats():
    """Return meta stats about the dataset."""
    scenes = set()
    biomes = set()
    for g in _genres:
        if g.get("scene"):
            scenes.add(g["scene"])
        if g.get("biome"):
            biomes.add(g["biome"])

    return {
        **_world.meta,
        "sceneCount": len(scenes),
        "biomeCount": len(biomes),
        "scenes": sorted(scenes),
        "biomes": sorted(biomes),
    }
