"""A pretend yoyaku.io for tests: invented records, no real name, no real price.

    python -m packages.api.tests.fake_shop --port 4601

It plays the three routes and the handoff address that the world API and the web
app rely on, plus the audio route. Change its behaviour while it runs:

    GET  /__control            what it was asked, what it is set to
    POST /__control            JSON object, any of:
      {"reset": true}                        everything back to the start
      {"mode": "off" | "preview" | "on"}     the shop's own switch
      {"key": "..."}                         preview key accepted by the handoff
      {"price": {"id": 1001, "amount_minor": 1500}}
      {"sell_out": 1001}                     sold: leaves the catalogue
      {"state": {"id": 1001, "state": "unavailable", "reason": "held"}}
      {"delay": 10}                          seconds before each answer
      {"error": 500}                         HTTP error on each shop route (null = stop)
      {"error_page": 2}                      error only on that catalogue page
      {"short": 0.3}                         catalogue cut to that share (null = stop)
      {"published": false}                   the yio routes do not exist yet
      {"redirect": "http://["}               every shop route answers 302 to that address (null = stop)
      {"written": 3600}                      answers dated that many seconds ago
      {"cookie": "name=value"}               cookie sent with each answer
      {"raw": {"audio": "[]"}}               exact text sent by the routes whose path
                                             holds "audio" ({} = stop)
"""

import argparse
import asyncio
import html
import json
import math
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import unquote

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response

AUDIO_HOST = "shop-audio.invalid"
PREVIEW_KEY = "test-preview-key"
SHOP_ROUTES = ("/wp-json/",)

# (title, artists, labels, styles, state): the first ones cover every state.
_SPECIAL = [
    ("First Light", ["Nora Plume"], ["Quiet Harbour"], ["Deep House", "House"], "buy"),
    ("Été sans fin", ["Björn Åkerfält"], ["Café Lointain"], ["Ambient"], "buy"),
    ("Drum & Biscuits", ["The Tin Kettles"], ["Kettle & Sons"], ["Drum & Bass"], "buy"),
    ("Don't Wait Up", ["Ida O'Fern"], ["The Long Corridor"], ["Minimal", "Tech House"], "buy"),
    ("Paper Lanterns", ["Nora Plume", "Oskar Vell"], ["Quiet Harbour"], ["Techno"], "reserve"),
    ("Next Season", ["Oskar Vell"], ["Far Signal"], ["Dub Techno"], "preorder"),
    ("Not Yet", ["Far Signal Unit"], ["Far Signal"], ["Electro"], "soon"),
    ("On Hold", ["Milo Grain"], ["Grain Store"], ["Acid"], "unavailable"),
    ("Kitchen Songs", ["Elsa Birk"], ["Grain Store"], ["Folk"], "buy"),
    ("Slash Reference", ["Milo Grain"], ["Grain Store"], ["Breakbeat"], "buy"),
    ("Last Copy", ["Elsa Birk"], ["Quiet Harbour"], ["Minimal House"], "buy"),
]
_STYLES = ["Deep House", "Techno", "Electro", "Ambient", "Minimal", "Breakbeat", "Disco", "Acid"]
_SKUS = {9: "9/Z", 1: "ZZT-002"}
_REASONS = {"buy": None, "unavailable": "held"}


def _records() -> dict:
    rows = list(_SPECIAL)
    rows += [
        (f"Untitled Study {n}", [f"Invented Artist {n % 7}"], [f"Invented Label {n % 5}"],
         [_STYLES[n % len(_STYLES)]], "buy")
        for n in range(1, 30)
    ]
    records = {}
    for n, (title, artists, labels, styles, state) in enumerate(rows):
        sku = _SKUS.get(n, f"ZZT{n + 1:03d}")
        records[1001 + n] = {
            "id": 1001 + n, "sku": sku, "title": title, "artists": artists, "labels": labels,
            "styles": styles, "format": '12"', "state": state,
            "reason": _REASONS.get(state, state),
            "price": {"amount_minor": 1000 + 50 * n, "currency": "EUR"},
            "added_at": (date(2026, 12, 1) - timedelta(days=n // 2)).isoformat(),
            "has_audio": n % 4 != 3,
        }
    return records


def _date(seconds_ago: float) -> str:
    then = datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)
    return then.strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeShop:
    def __init__(self):
        self.reset()
        self.app = FastAPI(title="Pretend shop", docs_url=None, redoc_url=None)
        self._routes()

    def reset(self) -> None:
        self.records = _records()
        self.mode = "on"
        self.key = PREVIEW_KEY
        self.delay = 0.0
        self.error = None
        self.error_page = None
        self.short = None
        self.published = True
        self.written = 0
        self.cookie = None
        self.redirect = None       # an address: every shop route answers 302 to it
        self.raw: dict = {}
        self.zipped = False        # `raw` holds gzip bytes (tests in Python only)
        self.calls: list = []      # every request received on a shop route
        self.handoffs: list = []   # every arrival on the handoff address
        self.busy = 0
        self.most_busy = 0

    def control(self, orders: dict) -> None:
        if orders.get("reset"):
            self.reset()
        for name in ("mode", "key", "delay", "error", "error_page", "short", "published",
                     "written", "cookie", "raw", "zipped", "redirect"):
            if name in orders:
                setattr(self, name, orders[name])
        if "price" in orders:
            order = orders["price"]
            self.records[order["id"]]["price"]["amount_minor"] = order["amount_minor"]
        if "sell_out" in orders:
            self.records[orders["sell_out"]].update(state="sold_out", reason="sold_out")
        if "state" in orders:
            order = orders["state"]
            self.records[order["id"]].update(state=order["state"], reason=order.get("reason"))

    def calls_to(self, part: str) -> list:
        return [c for c in self.calls if part in c["path"]]

    def _routes(self) -> None:
        app = self.app

        @app.middleware("http")
        async def behave(request: Request, call_next):
            if not request.url.path.startswith(SHOP_ROUTES):
                return await call_next(request)
            self.calls.append({
                "path": request.url.path, "query": unquote(request.url.query),
                "agent": request.headers.get("user-agent", ""), "at": time.monotonic(),
                "cookie": request.headers.get("cookie"),
            })
            self.busy += 1
            self.most_busy = max(self.most_busy, self.busy)
            try:
                if self.delay:
                    await asyncio.sleep(self.delay)
                if self.redirect:
                    return Response(status_code=302, headers={"Location": self.redirect})
                if self.error:
                    return Response("pretend failure", status_code=self.error)
                if not self.published and "/yio/v1/world/" in request.url.path:
                    return JSONResponse(
                        {"code": "rest_no_route", "message": "No route was found",
                         "data": {"status": 404}}, status_code=404,
                    )
                raw = next((v for k, v in self.raw.items() if k in request.url.path), None)
                if raw is not None:
                    response = Response(raw, media_type="application/json")
                    if self.zipped:
                        response.headers["Content-Encoding"] = "gzip"
                else:
                    response = await call_next(request)
                if self.cookie:
                    response.headers["Set-Cookie"] = self.cookie
                return response
            finally:
                self.busy -= 1

        @app.get("/wp-json/yio/v1/world/catalogue")
        async def catalogue(request: Request, page: int = 1, per_page: int = 200):
            if self.error_page == page:
                return Response("pretend failure", status_code=500)
            per_page = min(per_page, 200)
            base = str(request.base_url).rstrip("/")
            rows = [r for r in self.records.values()
                    if r["state"] != "sold_out" and r["reason"] != "hidden"]
            if self.short is not None:
                rows = rows[: int(len(rows) * self.short)]
            shown = rows[(page - 1) * per_page: page * per_page]
            return {
                "mode": self.mode, "generated_at": _date(self.written), "page": page,
                "pages": max(1, math.ceil(len(rows) / per_page)), "total": len(rows),
                "items": [
                    {**{k: v for k, v in r.items() if k != "reason"},
                     "url": f"{base}/release/{r['id']}/",
                     "image": {"thumb": f"{base}/cover/{r['id']}.svg",
                               "large": f"{base}/cover/{r['id']}.svg"}}
                    for r in shown
                ],
            }

        @app.get("/wp-json/yio/v1/world/availability")
        async def availability(ids: str = ""):
            wanted = [int(i) for i in ids.split(",") if i.isdigit()]
            if not wanted or len(wanted) > 50:
                return JSONResponse({"code": "bad_ids"}, status_code=400)
            return {
                "mode": self.mode, "checked_at": _date(self.written),
                "items": [
                    {k: self.records[i][k] for k in ("id", "sku", "state", "reason", "price")}
                    for i in wanted if i in self.records
                ],
                "unknown_ids": [i for i in wanted if i not in self.records],
            }

        @app.get("/wp-json/yoyaku/v1/audio/tracks/{sku}")
        async def audio(sku: str):
            if not re.fullmatch("[A-Za-z0-9_-]{2,32}", sku):  # like the real route
                return JSONResponse({"code": "rest_no_route"}, status_code=404)
            known = next((r for r in self.records.values() if r["sku"] == sku), None)
            if not known or not known["has_audio"]:
                return {"sku": sku, "tracks": [], "track_count": 0, "source": "none"}
            rows = [
                ("A1", "– Opening", "2:02", f"https://{AUDIO_HOST}/mp3/{sku}_A1.mp3"),
                ("B1", "Closing", None, f"https://{AUDIO_HOST}/mp3/{sku}_B1.mp3"),
                # The next ones must never reach a visitor.
                ("X1", "Not encrypted", "1:00", f"http://{AUDIO_HOST}/mp3/{sku}_X1.mp3"),
                ("X2", "Somewhere else", "1:00", f"https://elsewhere.invalid/{sku}_X2.mp3"),
                ("X3", "No sound", None, None),
            ]
            return {"sku": sku, "track_count": len(rows), "source": "playlist", "tracks": [
                {"idx": n, "position": p, "title": t, "duration": d, "preview_url": u}
                for n, (p, t, d, u) in enumerate(rows)
            ]}

        @app.get("/cover/{name}")
        async def cover(name: str):
            hue = sum(name.encode()) * 37 % 360
            return Response(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
                f'<rect width="100" height="100" fill="hsl({hue} 60% 45%)"/>'
                '<circle cx="50" cy="50" r="30" fill="#111"/></svg>',
                media_type="image/svg+xml",
            )

        @app.get("/release/{record_id}/", response_class=HTMLResponse)
        async def release(record_id: int):
            known = self.records.get(record_id)
            if not known:
                return HTMLResponse("<h1>Not found</h1>", status_code=404)
            return _page("Pretend shop: record", f"""<h1 data-testid="record">{html.escape(known['title'])}</h1>
<p data-testid="record-id">{record_id}</p>""")

        @app.get("/", response_class=HTMLResponse)
        async def home(world_add: str | None = None, world_key: str | None = None):
            if world_add is None:
                return _page("Pretend shop", '<h1 data-testid="shop">Pretend shop</h1>')
            return self._handoff(world_add, world_key)

        @app.get("/__control")
        async def state():
            return {
                "mode": self.mode, "delay": self.delay, "error": self.error,
                "error_page": self.error_page, "short": self.short, "published": self.published,
                "calls": len(self.calls), "last_calls": self.calls[-50:],
                "most_at_once": self.most_busy, "handoffs": self.handoffs,
                "records": {i: {k: r[k] for k in ("sku", "state", "reason", "price")}
                            for i, r in self.records.items()},
            }

        @app.post("/__control")
        async def change(request: Request):
            self.control(await request.json())
            return {"ok": True}

    def _handoff(self, world_add: str, world_key: str | None) -> HTMLResponse:
        """What the shop would do, written in plain words instead of a redirect."""
        ids = [int(i) for i in world_add.split(",")] if re.fullmatch(
            r"[0-9]+(,[0-9]+){0,19}", world_add) else []
        is_open = self.mode == "on" or (self.mode == "preview" and world_key == self.key)
        accepted = [i for i in ids if is_open and i in self.records
                    and self.records[i]["state"] == "buy"]
        refused = [i for i in ids if i not in accepted]
        goes_to = "checkout" if ids and not refused else "cart" if is_open else "record page"
        self.handoffs.append({
            "ids": ids, "accepted": accepted, "refused": refused,
            "goes_to": goes_to, "with_key": world_key is not None,
        })
        rows = "".join(
            f'<li data-testid="handoff-id" data-id="{i}" '
            f'data-result="{"accepted" if i in accepted else "refused"}">{i} '
            f'{html.escape(self.records[i]["title"]) if i in self.records else "unknown"}: '
            f'{"accepted" if i in accepted else "refused"}</li>'
            for i in ids
        )
        return _page("Pretend shop: handoff", f"""<h1>Pretend shop: handoff</h1>
<p>Ids received: <b data-testid="handoff-ids">{",".join(map(str, ids)) or "none"}</b></p>
<ul>{rows}</ul>
<p>Would go to: <b data-testid="handoff-goes-to">{goes_to}</b></p>
<p>Preview key: <b data-testid="handoff-key">{"received" if world_key is not None else "none"}</b></p>""")


def _page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(
        f'<!doctype html><html lang="en"><meta charset="utf-8"><title>{title}</title>'
        f'<meta name="viewport" content="width=device-width"><body>{body}</body></html>',
        headers={"Cache-Control": "no-store"},
    )


SUPPLIER = "supplier.invalid"  # keeps excerpts on its own server
RELAY = "relay.invalid"  # the shop's sound server, which plays them
PASS = "a-pass-of-the-shop.0123456789_xyz"


def kept_by_a_supplier(sku: str, lasts: int = 3600) -> str:
    """The answer about a record whose first excerpt is on the supplier's own server."""
    def row(n: int, position: str, address: str, kind: str = "p") -> dict:
        return {
            "idx": n, "position": position, "title": "Side", "preview_url": address,
            "stream_url": f"https://{RELAY}/track/{sku}/{n}", "token": PASS, "audio_kind": kind,
        }
    return json.dumps({"sku": sku, "expires_at": int(time.time()) + lasts, "tracks": [
        row(0, "A", f"https://{SUPPLIER}/a.mp3"),
        row(1, "B", f"https://{AUDIO_HOST}/b.mp3"),
        row(2, "C", f"https://{SUPPLIER}/c.mp3", "f"),  # opens the whole track: never given
    ]})


class RunningShop:
    """The pretend shop on a free port of this machine, for the length of a `with`."""

    def __init__(self):
        self.shop = FakeShop()
        self._server = uvicorn.Server(
            uvicorn.Config(self.shop.app, host="127.0.0.1", port=0, log_level="error")
        )
        self._thread = threading.Thread(target=self._server.run, daemon=True)

    def __enter__(self) -> "RunningShop":
        self._thread.start()
        deadline = time.monotonic() + 20
        while not self._server.started:
            if time.monotonic() > deadline:
                raise RuntimeError("the pretend shop did not start")
            time.sleep(0.02)
        port = self._server.servers[0].sockets[0].getsockname()[1]
        self.url = f"http://127.0.0.1:{port}"
        return self

    def __exit__(self, *_exc) -> None:
        self._server.should_exit = True
        self._server.force_exit = True
        self._thread.join(timeout=10)


def main() -> None:
    parser = argparse.ArgumentParser(description="Pretend yoyaku.io for tests")
    parser.add_argument("--port", type=int, default=4601)
    port = parser.parse_args().port
    print(
        "Start the world API next to it with:\n"
        f"  SHOP_BASE_URL=http://127.0.0.1:{port} SHOP_MODE=on SHOP_READ_EVERY=2 "
        f"SHOP_LIVE_MEMORY=0 SHOP_CALLS_PER_SECOND=100 SHOP_AUDIO_HOSTS={AUDIO_HOST} "
        "SHOP_SNAPSHOT=/tmp/shop-test.json",
        flush=True,
    )
    # The browser tests reuse their connection. With uvicorn's 5 s it can be dropped just as
    # it is taken again, and the next order fails with "socket hang up".
    uvicorn.run(FakeShop().app, host="127.0.0.1", port=port, log_level="warning", timeout_keep_alive=75)


if __name__ == "__main__":
    main()
