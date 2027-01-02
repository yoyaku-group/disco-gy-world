"""Routes /api/shop/*: what is on sale at yoyaku.io. Read only."""

from contextlib import asynccontextmanager
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse

from .. import map_data
from ..limits import limited, too_many, visitor_address
from . import models
from .catalogue import BadCursor, iso
from .config import ShopSettings
from .records import valid_sku
from .service import Shop
from .tracks import MOST_ROWS
from .upstream import ShopUnreachable, TooMany

_shop: Shop | None = None


@asynccontextmanager
async def _lifespan(_app):
    """Runs with the API: include_router() adds it to the application's own."""
    global _shop
    _shop = shop = Shop(ShopSettings.from_env())
    shop.start()
    try:
        yield
    finally:
        if _shop is shop:
            _shop = None
        await shop.stop()


def get_shop() -> Shop:
    if _shop is None:
        raise HTTPException(status_code=503, detail="The API is starting")
    return _shop


def search_records(q: str, limit: int) -> list:
    """Records that answer a text, for the general search. Never fails."""
    shop = _shop
    return shop.show(shop.catalogue.current.search(q, limit)) if shop else []


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/api/shop", tags=["shop"], lifespan=_lifespan)

_UNREACHABLE = {503: {"model": models.ShopError, "description": "The shop does not answer"}}


def _unreachable() -> JSONResponse:
    return JSONResponse(
        {"error": "shop_unreachable"}, status_code=503, headers={"Cache-Control": "no-store"}
    )


@router.get("/status", response_model=models.ShopStatus, dependencies=[Depends(_no_store)])
async def status(
    now: bool = Query(False, description="1: ask the shop where its own switch stands first"),
    shop: Shop = Depends(get_shop),
):
    """Purchase mode, and freshness of the catalogue."""
    if now:
        await shop.hear_switch()
    keeper = shop.catalogue
    updated_at, age = keeper.current.updated_at, keeper.age
    return {
        "mode": shop.mode,
        "catalogue": {
            "count": len(keeper.current),
            "on_sale": keeper.current.on_sale,
            "updated_at": None if updated_at is None else iso(updated_at),
            "age_seconds": None if age is None else int(age),
            "stale": keeper.stale,
        },
    }


@router.get("/genres", response_model=models.GenreCounts, dependencies=[Depends(_no_store)])
async def genres(shop: Shop = Depends(get_shop)):
    """Number of records that can be bought now, per genre of the map."""
    catalogue = shop.catalogue.current
    return {
        "mode": shop.mode, "counts": catalogue.genre_counts, "unplaced": catalogue.unplaced,
    }


@router.get(
    "/in-stock", response_model=models.InStock,
    dependencies=[Depends(limited("search")), Depends(_no_store)],
)
async def in_stock(
    genre: Optional[str] = Query(None, max_length=100, description="Genre slug"),
    q: Optional[str] = Query(None, max_length=100, description="Title, artist, label or sku"),
    state: Optional[Literal["buy", "later"]] = Query(
        None, description="buy: can be bought now. later: reserve, pre-order, coming soon"
    ),
    sort: Literal["new", "price_asc", "price_desc"] = "new",
    limit: int = Query(50, ge=1, le=100),
    cursor: Optional[str] = Query(None, max_length=100, description="`next` of the previous answer"),
    shop: Shop = Depends(get_shop),
):
    """Records in stock, by genre and text, a page at a time."""
    if genre is not None:
        genre = map_data.current().now(genre)
    catalogue = shop.catalogue.current
    try:
        total, records, more = catalogue.page(genre, q, sort, limit, cursor, state)
    except BadCursor as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    updated_at = catalogue.updated_at
    return {
        "mode": shop.mode,
        "updated_at": None if updated_at is None else iso(updated_at),
        "stale": shop.catalogue.stale,
        "total": total,
        "items": shop.show(records),
        "next": more,
    }


# `:path` because some references hold a slash ("9/X").
@router.get(
    "/record/{sku:path}", response_model=models.OneRecord, responses=_UNREACHABLE,
    dependencies=[Depends(_no_store)],
)
async def record(sku: str, shop: Shop = Depends(get_shop)):
    """One record in stock."""
    if shop.catalogue.current.updated_at is None:
        return _unreachable()  # nothing read yet: a record of the shop is not "not found"
    found = shop.catalogue.current.find(sku)
    if found is None:
        raise HTTPException(status_code=404, detail="Record not found")
    return {"mode": shop.mode, "record": shop.show([found])[0]}


@router.get(
    "/records",
    response_model=models.SomeRecords,
    responses=_UNREACHABLE,
    dependencies=[Depends(_no_store)],
)
async def records(
    sku: list[str] = Query(min_length=1, max_length=100, description="References, 100 at most"),
    shop: Shop = Depends(get_shop),
):
    """Several records by their references. One that is missing is no longer in stock."""
    catalogue = shop.catalogue.current
    if catalogue.updated_at is None:
        return _unreachable()  # nothing read yet: nobody knows what is in stock
    found = [catalogue.find(one) for one in dict.fromkeys(sku)]
    return {"mode": shop.mode, "records": shop.show([r for r in found if r])}


@router.get(
    "/live",
    response_model=models.Live,
    responses=_UNREACHABLE,
    dependencies=[Depends(_no_store)],
)
async def live(
    request: Request,
    ids: str = Query(
        pattern=r"^[1-9][0-9]{0,11}(,[1-9][0-9]{0,11}){0,19}$",
        description="1 to 20 record ids, separated by commas",
    ),
    shop: Shop = Depends(get_shop),
):
    """State and price right now, asked to the shop itself."""
    wanted = list(dict.fromkeys(int(i) for i in ids.split(",")))
    try:
        checked_at, items = await shop.live.check(
            wanted, shop.catalogue.current.by_id, visitor_address(request))
    except TooMany:
        raise too_many(1) from None
    except ShopUnreachable:
        return _unreachable()
    return {
        "mode": shop.mode,
        "checked_at": iso(checked_at),
        "handoff": f"{shop.settings.base_url}/?world_add=",
        "items": items,
    }


def _on_sale(shop: Shop, sku: str) -> dict | None:
    """The record that the catalogue holds, or 404. None: nothing read yet, nobody knows."""
    if not valid_sku(sku):
        raise HTTPException(status_code=422, detail="This is not a reference of the shop")
    catalogue = shop.catalogue.current
    if catalogue.updated_at is None:
        return None
    found = catalogue.find(sku)
    if found is None:
        raise HTTPException(status_code=404, detail="Record not found")
    return found


@router.get("/vinyl/{sku:path}", response_model=models.Vinyl, response_model_exclude_none=True,
            dependencies=[Depends(limited("search"))], responses=_UNREACHABLE)
async def vinyl(response: Response, sku: str = Path(max_length=64), shop: Shop = Depends(get_shop)):
    """Physical positions and label photos for a current pressing, without audio."""
    found = _on_sale(shop, sku)
    if found is None:
        return _unreachable()
    try:
        answer = await shop.vinyl.of(found["sku"])
    except ShopUnreachable:
        return _unreachable()
    response.headers["Cache-Control"] = "private, max-age=60"
    return answer


@router.get("/tracks/{sku:path}", response_model=models.TrackList, response_model_exclude_unset=True, responses=_UNREACHABLE)
async def tracks(
    request: Request, sku: str = Path(max_length=64), shop: Shop = Depends(get_shop)
):
    """Audio excerpts of a record in stock, at most 20."""
    found = _on_sale(shop, sku)
    if found is None:
        return _unreachable()
    try:
        excerpts = await shop.tracks.of(found["sku"], visitor_address(request))
    except TooMany:
        raise too_many(1) from None
    except ShopUnreachable:
        return _unreachable()
    return {"sku": found["sku"], "tracks": excerpts}


@router.get(
    "/clip/{index}/{sku:path}",
    status_code=302,
    response_class=RedirectResponse,
    responses={**_UNREACHABLE, 404: {"description": "No such excerpt"}},
)
async def clip(
    request: Request,
    index: int = Path(ge=0, lt=MOST_ROWS),
    sku: str = Path(max_length=64),
    shop: Shop = Depends(get_shop),
):
    """One excerpt that a supplier keeps: leads to the shop's sound server, with the pass of now."""
    found = _on_sale(shop, sku)
    if found is None:
        return _unreachable()
    try:
        address = await shop.tracks.clip(found["sku"], index, visitor_address(request))
    except TooMany:
        raise too_many(1) from None
    except ShopUnreachable:
        return _unreachable()
    if address is None:
        raise HTTPException(status_code=404, detail="No such excerpt")
    return RedirectResponse(address, status_code=302, headers={"Cache-Control": "no-store"})
