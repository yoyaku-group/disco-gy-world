"""Edition catalogue shared by the website and Records on iPhone."""
import json
import re
import sqlite3
import time
from contextlib import contextmanager
from typing import Literal

from anyio import from_thread
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from .. import best, edition_viewer, facets, map_data, settings
from ..inputs import ReleaseId, Text, Year
from ..limits import limited, turn
from ..shop.config import _base_url
from ..shop.routes import get_shop
from ..shop.service import Shop

router = APIRouter(prefix="/api/v1", tags=["World"], dependencies=[Depends(limited("catalogue"))])
scans = APIRouter(prefix="/api/v1", tags=["World"], dependencies=[Depends(limited("edition_scans"))])

# A fixed header also works when a scan was cached by a same-site viewer
# before opening the studio. No reflected origin, cookies or global CORS.
STUDIO_ORIGIN = "https://yoyaku.io"


@contextmanager
def archive(request):
    with turn("catalogue", request):
        with archive_db() as db:
            yield db


@contextmanager
def archive_db():
    path = settings.database("world-archive.db", "WORLD_ARCHIVE")
    if not path.is_file():
        raise HTTPException(503, "Edition catalogue offline")
    db = sqlite3.connect(path.resolve().as_uri() + "?immutable=1&mode=ro", uri=True)
    try:
        db.row_factory = sqlite3.Row
        deadline = time.monotonic() + 2
        db.set_progress_handler(lambda: int(time.monotonic() > deadline), 5000)
        yield db
    except sqlite3.OperationalError as exc:
        if str(exc) != "interrupted":
            raise
        raise HTTPException(503, "Please narrow this search") from exc
    finally:
        db.close()


@router.get("/radio")
def radio(response: Response):
    """The station follows the same host as the storefront, including in rehearsals."""
    response.headers["Cache-Control"] = "no-store"
    base = _base_url()
    if not base:
        raise HTTPException(503, "Station offline")
    return {"endpoint": base + "/wp-json/yoyaku/v1/radio/"}


@router.get("/map")
def world_map():
    """The same coordinates and colours as the interactive map."""
    return json.loads((map_data.data_folder() / "map.json").read_text(encoding="utf-8"))


@router.get("/timeline")
def timeline(request: Request, genre: Text = None, year_min: Year = 0, year_max: Year = 2100):
    """Exact counts by pressing year. Zero denotes an undated edition."""
    if year_min > year_max:
        raise HTTPException(422, "Reversed years")
    with archive(request) as db:
        series = db.execute("SELECT year,n FROM volume WHERE genre=? ORDER BY year", (genre or "",))
        return {
            "years": {r["year"]: r["n"] for r in series},
            "genres": {g: n for g, n in db.execute(
                "SELECT genre,SUM(n) FROM volume WHERE genre != '' AND year BETWEEN ? AND ? GROUP BY genre",
                (year_min, year_max))},
            "extra": [dict(row) for row in db.execute("SELECT * FROM extra ORDER BY name")],
        }


def offers(shop, rows=None):
    catalogue = shop.catalogue.current.editions
    values = catalogue.values() if rows is None else (
        catalogue[row["id"]] for row in rows if row["id"] in catalogue)
    return {r["discogs_id"]: r for r in shop.show(list(values))}


def edition(row, sale):
    item = dict(row)
    videos = []
    for value in item.pop("videos").split("|"):
        parts = value.split("~", 2)
        if len(parts) == 3 and re.fullmatch(r"[a-zA-Z0-9_-]{11}", parts[0]):
            videos.append({"id": parts[0], "title": parts[2]})
    item["videos"] = videos
    item["styles"] = [s for s in item["styles"].split("|") if s]
    item["year"] = item["year"] or None
    item["legacy"] = bool(item.get("legacy"))
    item["shop"] = None if item["legacy"] else sale.get(item["id"])
    return item


def no_longer_playable(db, index, shop_audio):
    """Check only the small set of reviewed exclusions, before applying a page limit."""
    candidates = [rid for rid, row in index.items() if row.unavailable_videos and rid not in shop_audio]
    if not candidates:
        return []
    rows = db.execute("SELECT * FROM edition WHERE id IN (SELECT value FROM json_each(?))",
                      [json.dumps(candidates)])
    silent = []
    for row in rows:
        item = edition(row, {})
        reviewed = edition_viewer.matched(item, index)
        if reviewed and not item["legacy"] and not edition_viewer.available_videos(item["videos"], reviewed):
            silent.append(item["id"])
    return silent


def listed_editions(rows, sale, index):
    items = [edition(r, sale) for r in rows]
    for item in items:
        if not item["legacy"] and item["videos"] and item["id"] in index:
            item["videos"] = edition_viewer.available_videos(item["videos"], edition_viewer.matched(item, index))
    return items


def ids(sale, answer) -> list[int]:
    return [k for k, item in sale.items() if answer(item)]


def on_sale(item) -> bool:
    return item["state"] == "buy"


@router.get("/facets")
def narrow(request: Request, response: Response, genre: str = Query(max_length=300), year: int = Query(ge=0, le=9999),
           shop: Shop = Depends(get_shop)):
    """What the pressings of a genre in a year can be narrowed to."""
    response.headers["Cache-Control"] = "private, no-store"
    sold = ids(offers(shop), on_sale)
    with archive(request) as db:
        return facets.count(db, genre, year, sold)


@router.get("/search")
@router.get("/releases")
def releases(request: Request, response: Response, genre: Text = None, q: Text = None,
             year_min: Year = 0, year_max: Year = 2100, mode: Literal["all", "listen", "available"] = "all",
             master: int | None = Query(None, ge=1, le=2**31 - 1),
             cursor: str | None = Query(None, pattern=r"^\d{1,4}-\d{1,10}$"),
             country: Text = None, format: facets.Format | None = None, sort: facets.Sort = "newest",
             limit: int = Query(30, ge=1, le=100), shop: Shop = Depends(get_shop)):
    """Newest year first when browsing, descending edition ID for text searches. Pass next as cursor with exactly the same filters.

    sort=best puts the record that a text search asks for first, and each record once before its
    other pressings. sort=wanted, country and format need a genre and one single year."""
    response.headers["Cache-Control"] = "private, no-store"
    if year_min > year_max:
        raise HTTPException(422, "Reversed years")
    tokens = re.findall(r"[^\W_]+", q or "")[:8]
    if q and not tokens:
        return {"items": [], "next": None}
    if sort == "best" and not tokens:
        raise HTTPException(422, "sort=best needs words to look for")
    index = edition_viewer.pilot()
    sale = offers(shop) if mode != "all" else None
    shop_audio = ids(sale, lambda item: item["has_audio"]) if mode == "listen" else None
    silent = []
    if shop_audio is not None:
        with archive(request) as db:
            silent = no_longer_playable(db, index, set(shop_audio))
    if country or format or sort == "wanted":
        if not genre or year_min != year_max or tokens or master:
            raise HTTPException(422, "sort=wanted, country and format need a genre and one single year")
        with archive(request) as db:
            if not facets.known(db):
                raise HTTPException(503, "No countries and formats in this catalogue yet")
            rows, more = facets.page(
                db, genre, year_min, country=country, form=format, sort=sort, cursor=cursor, limit=limit,
                playable_or=shop_audio, silent=silent,
                among=ids(sale, on_sale) if mode == "available" else None)
        sale = offers(shop, rows) if sale is None else sale
        return {"items": listed_editions(rows, sale, index), "next": more}
    audible = json.dumps(shop_audio) if shop_audio is not None else None
    asked = " ".join(tokens)
    if tokens and mode != "available":
        filters = []
        if genre:
            filters.append(("SELECT release FROM filing WHERE genre=? AND year BETWEEN ? AND ?", [genre, year_min, year_max]))
        elif year_min > 0 or year_max < 2100:
            filters.append(("SELECT id FROM edition WHERE year BETWEEN ? AND ?", [year_min, year_max]))
        if master:
            filters.append(("SELECT id FROM edition WHERE master=?", [master]))
        where, params = "1", []
        if audible:
            where, params = "(e.videos<>'' OR (e.legacy=0 AND e.id IN (SELECT value FROM json_each(?))))", [audible]
        if silent:
            where += " AND e.id NOT IN (SELECT value FROM json_each(?))"
            params.append(json.dumps(silent))
        words = " AND ".join('"' + t + '"' for t in tokens)
        with archive(request) as db:
            rows, more = best.search(db, words, filters, where, params, asked, sort, cursor, limit)
        sale = offers(shop, rows) if sale is None else sale
        return {"items": listed_editions(rows, sale, index), "next": more}
    # Scan the covering index in order for ordinary browsing.
    filed = genre and not (master or mode == "available")
    src = "filing f CROSS JOIN edition e ON e.id=f.release" if filed else "edition e"
    key = "f.year,f.release" if filed else "e.year,e.id"
    year, identifier = key.split(",")
    clauses = [year + " BETWEEN ? AND ?"]
    params = [year_min, year_max]
    if genre:
        clauses.append("f.genre=?" if filed else
                       "EXISTS (SELECT 1 FROM filing WHERE genre=? AND year=e.year AND release=e.id)")
        params.append(genre)
    if cursor and not tokens:
        clauses.append(f"({key}) < (?,?)")
        params.extend(map(int, cursor.split("-")))
    if master:
        clauses.append("e.master=?")
        params.append(master)
    if mode == "available":
        clauses.append("e.legacy=0 AND e.id IN (SELECT value FROM json_each(?))")
        params.append(json.dumps(ids(sale, on_sale)))
    if mode == "listen":
        clauses.append("(" + ("f.playable=1" if filed else "e.videos<>''")
                       + " OR (e.legacy=0 AND e.id IN (SELECT value FROM json_each(?))))")
        params.append(audible)
        if silent:
            clauses.append("e.id NOT IN (SELECT value FROM json_each(?))")
            params.append(json.dumps(silent))
    sql = f"SELECT e.* FROM {src} WHERE {' AND '.join(clauses)}"
    with archive(request) as db:
        if tokens:  # What is on sale is a short list: it is read whole, then its words are looked at.
            rows, more = best.stocked(db.execute(sql, params), asked, sort, cursor, limit)
        else:
            found = db.execute(f"{sql} ORDER BY {year} DESC,{identifier} DESC LIMIT ?", [*params, limit + 1]).fetchall()
            more = None if len(found) <= limit else f"{found[limit-1]['year']}-{found[limit-1]['id']}"
            rows = [dict(row) for row in found[:limit]]
        rows = [facets.heard(db, row) for row in rows]
    if mode == "all":
        sale = offers(shop, rows)
    return {"items": listed_editions(rows, sale, index), "next": more}


def lookup(db, release_id):
    row = db.execute("SELECT * FROM edition WHERE id=?", (release_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Edition not found")
    return row


@router.get("/releases/{release_id}")
def detail(release_id: ReleaseId, request: Request, response: Response, shop: Shop = Depends(get_shop)):
    response.headers["Cache-Control"] = "private, no-store"
    with archive(request) as db:
        row = lookup(db, release_id)
        item = edition(row, offers(shop, [row]))
        first, count = db.execute("SELECT MIN(NULLIF(year,0)),COUNT(*) FROM edition WHERE master=?",
                                  (row["master"],)).fetchone()
    return {**item, "videos": edition_viewer.detail_videos(item),
            "first_year": first or item["year"], "pressings": count or 1}


@router.get("/vision")
def vision(request: Request, response: Response):
    """Reviewed editions for consecutive inspection. No pricing or shop reads."""
    response.headers["Cache-Control"] = "private, no-store"
    reviewed = edition_viewer.pilot()
    entries = []
    with archive(request) as db:
        for release in reviewed:
            row = db.execute("SELECT * FROM edition WHERE id=?", (release,)).fetchone()
            if row and edition_viewer.matched(row, reviewed):
                entries.append(edition_viewer.viewer(edition(row, {}), reviewed))
    return {"items": entries}


@router.get("/releases/{release_id}/viewer")
def physical_edition(release_id: ReleaseId, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    with archive(request) as db:
        item = edition(lookup(db, release_id), {})
    result = edition_viewer.viewer(item, edition_viewer.pilot())
    if result["images"]:
        response.headers["Access-Control-Allow-Origin"] = STUDIO_ORIGIN
    return result


@scans.get("/releases/{release_id}/viewer/scans/{key}")
def scan(release_id: ReleaseId, key: str, request: Request):
    with turn("edition_scans", request):
        reviewed = edition_viewer.pilot()
        entry = reviewed.get(release_id)
        if not entry or not any(image.key == key for image in entry.images):
            raise HTTPException(404, "Scan not available for this edition")
        with archive_db() as db:
            if not edition_viewer.matched(lookup(db, release_id), reviewed):
                raise HTTPException(404, "Scan not available for this edition")
        # Release the DB first. Keep the bounded scan turn to the end of the
        # socket read, including the overall deadline on the event loop.
        image = from_thread.run(edition_viewer.read_scan, release_id, key)
        if isinstance(image, Response) and image.status_code == 200 and image.media_type == "image/jpeg":
            image.headers["Access-Control-Allow-Origin"] = STUDIO_ORIGIN
        return image


@router.get("/recommendations")
def recommendations(request: Request, response: Response, release_id: int = Query(ge=1, le=2**31-1),
                    shop: Shop = Depends(get_shop)):
    """Contemporaries on the same label or in the same style, excluding other pressings."""
    response.headers["Cache-Control"] = "private, no-store"
    with archive(request) as db:
        base = lookup(db, release_id)
        tokens = re.findall(r"[^\W_]+", base["styles"].split("|")[0])[:4]
        if not tokens:
            return {"items": []}
        query = " AND ".join('"' + t + '"' for t in tokens)
        rows = db.execute("""SELECT * FROM edition WHERE id IN
            (SELECT rowid FROM words WHERE words MATCH ? LIMIT 2000)
            AND id<>? AND (? IS NULL OR master IS NOT ?) AND videos<>''
            AND instr('|'||styles||'|', '|'||?||'|')>0
            ORDER BY (label=?) DESC, abs(year-?), id LIMIT 12""",
            (query, release_id, base["master"], base["master"], base["styles"].split("|")[0],
             base["label"], base["year"])).fetchall()
        sale = offers(shop, rows)
        items = listed_editions(rows, sale, edition_viewer.pilot())
        return {"items": [item for item in items if item["videos"] or (item["shop"] or {}).get("has_audio")]}
