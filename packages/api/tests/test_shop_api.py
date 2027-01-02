"""The routes /api/shop/* and the records of /api/search, against the pretend shop."""

import asyncio
import json
import threading
import time
from dataclasses import replace

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from packages.api import map_data
from packages.api.main import app
from packages.api.limits import visitor_address
from packages.api.shop.live import LiveCheck
from packages.api.tests.fake_shop import (
    AUDIO_HOST, PASS, RELAY, SUPPLIER, RunningShop, kept_by_a_supplier,
)

RECORD_KEYS = {
    "id", "sku", "title", "artists", "labels", "format", "styles", "genres", "state", "price",
    "url", "image", "added_at", "has_audio", "year", "bpm", "discogs_id", "camelot",
}


def until(condition, message: str) -> None:
    """Wait for an event, not for a time: a busy machine can be slow, and after a lost
    connection the next reading of the catalogue comes one minute later."""
    deadline = time.monotonic() + 90
    while not condition():
        assert time.monotonic() < deadline, message
        time.sleep(0.02)


@pytest.fixture(scope="module")
def server():
    with RunningShop() as running:
        yield running


@pytest.fixture
def start(server, monkeypatch, tmp_path):
    """Start the API next to the pretend shop, or restart it; returns a client."""
    server.shop.reset()
    opened = []

    def stop():
        while opened:
            opened.pop().__exit__(None, None, None)

    def start_api(records=40, **environment):
        stop()
        values = {
            "SHOP_BASE_URL": server.url, "SHOP_MODE": "on", "SHOP_AUDIO_HOSTS": AUDIO_HOST,
            "SHOP_SNAPSHOT": str(tmp_path / "shop.json"),
            "SHOP_TRACKS_AHEAD": "0",  # only the visitors ask
            "SHOP_CALLS_PER_SECOND": "100",
            **environment,
        }
        for name, value in values.items():
            if value is None:
                monkeypatch.delenv(name, raising=False)
            else:
                monkeypatch.setenv(name, value)
        client = TestClient(app, client=("127.0.0.1", 50000))  # the caller is our own proxy
        client.__enter__()
        opened.append(client)
        until(lambda: client.get("/api/shop/status").json()["catalogue"]["count"] == records,
              "the catalogue was not read")
        return client

    yield start_api
    stop()


@pytest.fixture
def fake(server):
    return server.shop


class TestWithoutShop:
    def check_empty(self, client):
        status = client.get("/api/shop/status").json()
        assert status == {"mode": "off", "catalogue": {
            "count": 0, "on_sale": 0, "updated_at": None, "age_seconds": None, "stale": True}}
        assert client.get("/api/shop/genres").json() == {"mode": "off", "counts": {}, "unplaced": 0}
        assert client.get("/api/shop/in-stock").json() == {
            "mode": "off", "updated_at": None, "stale": True, "total": 0, "items": [], "next": None}
        for path in ("record/ZZT001", "records?sku=ZZT001", "live?ids=1001"):  # not known, which is not "not found"
            response = client.get(f"/api/shop/{path}")
            assert response.status_code == 503 and response.json() == {"error": "shop_unreachable"}, path
        assert client.get("/api/health").status_code == 200
        found = client.get("/api/search?q=techno").json()
        assert found["records"] == [] and found["count"] > 0

    def test_routes_not_online_yet(self, start, fake, caplog):
        fake.control({"published": False})
        self.check_empty(start(records=0))
        assert not [r for r in caplog.records
                    if r.name.startswith("packages.api.shop") and r.levelname != "INFO"]

    def test_unconfigured_install_starts_and_calls_nobody(self, start, fake, monkeypatch):
        for name in ("SHOP_MODE", "SHOP_MODE_FILE", "SHOP_BASE_URL"):
            monkeypatch.delenv(name, raising=False)
        client = start(records=0, SHOP_BASE_URL=None, SHOP_MODE=None)
        self.check_empty(client)
        assert client.get("/api/shop/tracks/ZZT001").status_code == 503
        assert fake.calls == []

    def test_restart_while_the_shop_is_silent(self, start, fake):
        start()
        fake.control({"error": 500})
        client = start()
        assert client.get("/api/shop/record/ZZT001").json()["record"]["price"]


class TestSlowShop:
    def test_other_routes_answer_while_the_shop_takes_ten_seconds(self, start, fake):
        client = start()
        fake.control({"delay": 10})
        results = {}

        def ask(name, url):
            started = time.monotonic()
            results[name] = (client.get(url).status_code, time.monotonic() - started)

        waiting = [
            threading.Thread(target=ask, args=(f"live{n}", f"/api/shop/live?ids={1001 + n}"))
            for n in range(20)
        ] + [threading.Thread(target=ask, args=("tracks", "/api/shop/tracks/ZZT001"))]
        for thread in waiting:
            thread.start()
        until(lambda: fake.busy >= 2, "the shop is not being slow")
        for url in ("/api/health", "/api/genres/acid", "/api/shop/status", "/api/shop/in-stock",
                    "/api/shop/record/ZZT001", "/api/search?q=deep+house"):
            started = time.monotonic()
            assert client.get(url).status_code == 200
            assert time.monotonic() - started < 3, url
        assert not results, "the slow answers were still pending"
        for thread in waiting:
            thread.join()
        assert {status for status, _ in results.values()} == {503}
        assert max(t for name, (_, t) in results.items() if name.startswith("live")) < 6


class TestMode:
    @pytest.mark.parametrize("world,shop,mode", [
        ("on", "on", "on"), ("on", "preview", "preview"), ("preview", "on", "preview"),
        ("on", "off", "off"), ("off", "on", "off"), ("on", "ON!", "off"), ("on", None, "off"),
        ("typo", "on", "off"),
    ])
    def test_most_restrictive(self, start, fake, world, shop, mode):
        fake.control({"mode": shop})
        client = start(SHOP_MODE=world)
        for path in ("status", "genres", "in-stock", "record/ZZT001", "live?ids=1001"):
            assert client.get(f"/api/shop/{path}").json()["mode"] == mode, path

    def test_switch_file_works_without_a_restart(self, start, tmp_path):
        switch = tmp_path / "mode"
        switch.write_text("on")
        client = start(SHOP_MODE=None, SHOP_MODE_FILE=str(switch))
        assert client.get("/api/shop/status").json()["mode"] == "on"
        switch.write_text("off\n")
        assert client.get("/api/shop/status").json()["mode"] == "off"
        switch.unlink()
        assert client.get("/api/shop/status").json()["mode"] == "off"

    def test_an_open_page_hears_the_shop_stop_and_start_again(self, start, fake):
        client = start(SHOP_LIVE_MEMORY="0")

        def mode(question="?now=1"):
            return client.get(f"/api/shop/status{question}").json()["mode"]

        fake.control({"mode": "off"})
        assert mode("") == "on", "a first drawing does not wait for the shop"
        assert mode() == "off"
        fake.control({"mode": "on"})
        assert mode() == "on"

    def test_a_crowd_of_open_pages_asks_one_question(self, start, fake):
        client = start()
        for _ in range(5):
            assert client.get("/api/shop/status?now=1").json()["mode"] == "on"
        assert len(fake.calls_to("availability")) == 1

    def test_the_last_word_stands_while_the_shop_is_silent(self, start, fake):
        client = start()
        fake.control({"error": 500})
        assert client.get("/api/shop/status?now=1").json()["mode"] == "on"
        assert fake.calls_to("availability")

    def test_nothing_is_asked_while_the_site_does_not_sell(self, start, fake):
        assert start(SHOP_MODE="off").get("/api/shop/status?now=1").json()["mode"] == "off"
        assert not fake.calls_to("availability")


class TestShapes:
    def test_status(self, start):
        data = start().get("/api/shop/status").json()
        assert data["mode"] == "on"
        assert data["catalogue"]["stale"] is False and data["catalogue"]["age_seconds"] < 30
        assert data["catalogue"]["updated_at"].endswith("Z")

    def test_genres_add_up(self, start):
        client = start()
        data = client.get("/api/shop/genres").json()
        # Folk, drum & bass, and four records of plain techno: the fifth is to reserve.
        assert data["unplaced"] == 1
        for slug, count in data["counts"].items():
            wanted = {"genre": slug, "state": "buy"}
            assert client.get("/api/shop/in-stock", params=wanted).json()["total"] == count

    def test_a_count_holds_only_what_can_be_bought(self, start):
        """A number on a hill is a promise: a pre-order alone gives none."""
        client = start()
        only = client.get("/api/shop/in-stock?genre=dubtechno").json()
        assert [r["state"] for r in only["items"]] == ["preorder"]
        assert "dubtechno" not in client.get("/api/shop/genres").json()["counts"]
        catalogue = client.get("/api/shop/status").json()["catalogue"]
        assert (catalogue["count"], catalogue["on_sale"]) == (40, 36)

    def test_in_stock_by_state(self, start):
        client = start()
        buy = client.get("/api/shop/in-stock?state=buy&limit=100").json()
        assert buy["total"] == 36 and {r["state"] for r in buy["items"]} == {"buy"}
        later = client.get("/api/shop/in-stock?state=later").json()
        assert {r["state"] for r in later["items"]} == {"reserve", "preorder", "soon"}
        assert later["total"] == 3
        held = client.get("/api/shop/in-stock?q=on hold").json()["items"]
        assert [r["state"] for r in held] == ["unavailable"], "found by its name, in neither list"

    def test_in_stock(self, start):
        client = start()
        first = client.get("/api/shop/in-stock?limit=30").json()
        assert set(first) == {"mode", "updated_at", "stale", "total", "items", "next"}
        assert first["total"] == 40 and len(first["items"]) == 30
        assert all(set(r) == RECORD_KEYS for r in first["items"])
        second = client.get("/api/shop/in-stock", params={"limit": 30, "cursor": first["next"]}).json()
        assert len(second["items"]) == 10 and second["next"] is None
        assert len({r["id"] for r in first["items"] + second["items"]}) == 40
        found = client.get("/api/shop/in-stock", params={"q": "ete", "genre": "ambient"}).json()
        assert [r["title"] for r in found["items"]] == ["Été sans fin"]
        prices = [r["price"]["amount_minor"]
                  for r in client.get("/api/shop/in-stock?sort=price_desc").json()["items"]]
        assert prices == sorted(prices, reverse=True)

    @pytest.mark.parametrize("query,status", [
        ("limit=0", 422), ("limit=101", 422), ("sort=best", 422), ("state=held", 422), ("cursor=zzz", 400),
        ("q=" + "a" * 101, 422),
    ])
    def test_in_stock_refusals(self, start, query, status):
        assert start().get(f"/api/shop/in-stock?{query}").status_code == status

    def test_record(self, start):
        client = start()
        data = client.get("/api/shop/record/ZZT001").json()
        assert set(data) == {"mode", "record"} and set(data["record"]) == RECORD_KEYS
        assert data["record"]["genres"] == ["deephouse", "house"]
        assert client.get("/api/shop/record/zzt001").json() == data
        for path in ("9/Z", "9%2FZ"):
            assert client.get(f"/api/shop/record/{path}").json()["record"]["id"] == 1010
        for path in ("NOPE", "%2E%2E%2Fstatus", "%00", "a" * 500):
            assert client.get(f"/api/shop/record/{path}").status_code == 404

    def test_records(self, start):
        client = start()
        asked = ["9/Z", "ZZT001", "NOPE", "ZZT001"]
        data = client.get("/api/shop/records", params={"sku": asked}).json()
        assert [r["id"] for r in data["records"]] == [1010, 1001]
        assert data["records"][1] == client.get("/api/shop/record/ZZT001").json()["record"]
        assert client.get("/api/shop/records").status_code == 422
        assert client.get("/api/shop/records", params={"sku": ["A"] * 101}).status_code == 422

    def test_live(self, start, server, fake):
        client = start()
        fake.control({"sell_out": 1002, "price": {"id": 1001, "amount_minor": 2222}})
        response = client.get("/api/shop/live?ids=1002,1001,1001,999")
        data = response.json()
        assert set(data) == {"mode", "checked_at", "handoff", "items"}
        assert data["handoff"] == f"{server.url}/?world_add="
        assert response.headers["cache-control"] == "no-store"
        assert data["items"] == [
            {"id": 1002, "sku": "ZZT-002", "state": "sold_out", "reason": "sold_out",
             "price": {"amount_minor": 1050, "currency": "EUR"}},
            {"id": 1001, "sku": "ZZT001", "state": "buy", "reason": None,
             "price": {"amount_minor": 2222, "currency": "EUR"}},
            {"id": 999, "sku": None, "state": "unavailable", "reason": "not_purchasable",
             "price": None},
        ]

    @pytest.mark.parametrize("ids", [
        "", "a", "1,", ",1", "1;2", "-1", "0", "1.5", "1e3", "1 ,2", "https://elsewhere.invalid",
        "1%26per_page=9", "٣", "9" * 13, ",".join(map(str, range(1, 22))),
    ])
    def test_live_accepts_only_ids(self, start, fake, ids):
        client = start()
        assert client.get(f"/api/shop/live?ids={ids}").status_code == 422
        assert not fake.calls_to("availability")

    def test_tracks(self, start, fake):
        client = start()
        data = client.get("/api/shop/tracks/ZZT001").json()
        assert data["sku"] == "ZZT001"
        assert [t["title"] for t in data["tracks"]] == ["A1 Opening", "B1 Closing"]
        assert all(t["url"].startswith(f"https://{AUDIO_HOST}/") for t in data["tracks"])
        assert client.get("/api/shop/tracks/zzt001").json() == data, "the shop's own spelling"
        assert len(fake.calls_to("audio/tracks/ZZT001")) == 1

    @pytest.mark.parametrize("sku,path", [
        ("9/Z", "9/Z"), ("9/Z", "9%2FZ"), ("ZZT 3", "ZZT%203"), ("ZZT 3", "zzt%203"),
    ])
    def test_tracks_of_a_reference_with_a_space_or_a_slash(self, start, fake, sku, path):
        fake.records[1003]["sku"] = "ZZT 3"
        response = start().get(f"/api/shop/tracks/{path}")
        # The shop's route refuses such references today: asked all the same, no excerpt.
        assert response.status_code == 200 and response.json() == {"sku": sku, "tracks": []}
        assert [c["path"].rsplit("/tracks/")[1] for c in fake.calls_to("audio")] == [sku]

    def test_every_list_says_which_records_can_be_heard(self, start, fake):
        client = start()
        fake.control({"raw": {"audio/tracks/ZZT001": json.dumps({"tracks": [
            {"title": "A1", "preview_url": "https://elsewhere.invalid/a.mp3"}]})}})

        def heard():
            lists = {
                path: {r["sku"]: r["has_audio"] for r in client.get(path).json()[name]}
                for path, name in (
                    ("/api/shop/in-stock?limit=100", "items"), ("/api/search?q=nora", "records"),
                    ("/api/shop/records?sku=ZZT001&sku=ZZT003", "records"))
            }
            lists["record"] = {
                sku: client.get(f"/api/shop/record/{sku}").json()["record"]["has_audio"]
                for sku in ("ZZT001", "ZZT003")
            }
            return [answers["ZZT001"] for answers in lists.values()], [
                answers["ZZT003"] for name, answers in lists.items() if "search" not in name]

        assert heard() == ([True] * 4, [True] * 3)
        assert client.get("/api/shop/tracks/ZZT001").json() == {"sku": "ZZT001", "tracks": []}
        assert heard() == ([False] * 4, [True] * 3)
        assert client.get("/api/shop/genres").json()["counts"], "still on sale"

    def test_an_excerpt_kept_by_a_supplier_leads_to_the_shops_sound_server(self, start, fake):
        client = start(SHOP_AUDIO_SUPPLIERS=SUPPLIER, SHOP_AUDIO_RELAY=RELAY)
        fake.control({"raw": {"audio/tracks/ZZT001": kept_by_a_supplier("ZZT001")}})
        urls = [t["url"] for t in client.get("/api/shop/tracks/ZZT001").json()["tracks"]]
        assert urls == ["/api/shop/clip/0/ZZT001", f"https://{AUDIO_HOST}/b.mp3"]
        answer = client.get(urls[0], follow_redirects=False)
        assert answer.status_code == 302
        assert answer.headers["location"] == f"https://{RELAY}/track/ZZT001/0?token={PASS}"
        assert answer.headers["cache-control"] == "no-store"
        assert len(fake.calls_to("audio")) == 1, "the pass came with the list"

        for path, status in [
            ("1/ZZT001", 404), ("2/ZZT001", 404), ("99/ZZT001", 404), ("0/ZZT002", 404),
            ("0/NOPE", 404), ("100/ZZT001", 422), ("x/ZZT001", 422), ("0/a%5Cb", 422),
        ]:
            answer = client.get(f"/api/shop/clip/{path}", follow_redirects=False)
            assert answer.status_code == status, path

    def test_without_a_pass_and_without_the_shop_no_excerpt_of_a_supplier(self, start, fake, monkeypatch):
        monkeypatch.setattr("packages.api.shop.tracks.PASS_KEPT", 0)
        client = start(SHOP_AUDIO_SUPPLIERS=SUPPLIER, SHOP_AUDIO_RELAY=RELAY)
        fake.control({"raw": {"audio/tracks/ZZT001": kept_by_a_supplier("ZZT001", lasts=60)}})
        assert client.get("/api/shop/tracks/ZZT001").status_code == 200
        fake.control({"raw": {}, "error": 500})
        answer = client.get("/api/shop/clip/0/ZZT001", follow_redirects=False)
        assert (answer.status_code, answer.json()) == (503, {"error": "shop_unreachable"})

    def test_tracks_of_unknown_records_never_reach_the_shop(self, start, fake):
        client = start(SHOP_TRACKS_PER_MINUTE="5")
        for n in range(20):
            assert client.get(f"/api/shop/tracks/NOPE{n}").status_code == 404
        assert not fake.calls_to("audio")
        assert len(client.get("/api/shop/tracks/ZZT001").json()["tracks"]) == 2

    @pytest.mark.parametrize("sku", [
        "a%3Fb", "..%2F..%2Fwp%2Fv2%2Fusers", "a%2F..%2Fb", "a%5Cb", "%2F%2Felsewhere.invalid",
        "a%0Ab", "a%2525", "a" * 65, "%20a",
    ])
    def test_tracks_accept_only_references(self, start, fake, sku):
        client = start()
        assert client.get(f"/api/shop/tracks/{sku}").status_code in (404, 422)
        assert not fake.calls_to("audio")

    @pytest.mark.parametrize("address", [
        "javascript:1", "http://[", "//[", "http://host:port/", "http://a b/", "https://elsewhere.invalid/",
    ])
    def test_redirect_is_no_answer(self, start, fake, caplog, address):
        client = start(SHOP_LIVE_MEMORY="0")
        fake.control({"redirect": address})
        for path in ("/api/shop/live?ids=1001", "/api/shop/tracks/ZZT001"):
            response = client.get(path)
            assert (response.status_code, response.json()) == (503, {"error": "shop_unreachable"}), path
        assert not [r for r in caplog.records if r.exc_info]

    def test_live_counts_the_visitor_of_the_excerpts(self, start, monkeypatch):
        client, asked = start(), []
        check = LiveCheck.check

        async def noted(self, wanted, listed, visitor=None):
            asked.append(visitor)
            return await check(self, wanted, listed, visitor)

        monkeypatch.setattr(LiveCheck, "check", noted)
        client.get("/api/shop/live?ids=1001", headers={"X-Real-IP": "2001:db8:1:2:3::4"})
        assert asked == ["2001:db8:1:2::/64"]

    def test_tracks_are_shared_out_between_visitors(self, start, fake):
        client = start(SHOP_TRACKS_PER_VISITOR="3")

        def ask(sku, address):
            return client.get(f"/api/shop/tracks/{sku}", headers={"X-Real-IP": address}).status_code

        busy = [ask(f"ZZT00{n}", "203.0.113.1") for n in (4, 5, 6, 7)]
        assert busy == [200, 200, 200, 429]
        assert ask("ZZT007", "203.0.113.2") == 200
        assert ask("ZZT007", "203.0.113.1") == 200, "a known answer costs nothing"
        assert len(fake.calls_to("audio")) == 4

    @pytest.mark.parametrize("path", ["/api/shop/live?ids=1001", "/api/shop/tracks/ZZT001"])
    def test_a_crowd_is_not_a_shop_that_is_down(self, start, monkeypatch, path):
        """The web app asks again by itself after a 429, and says "the shop is not answering" after a 503."""
        monkeypatch.setattr("packages.api.shop.live.MAX_WAITING", 0)
        client = start(SHOP_TRACKS_PER_VISITOR="1")
        assert client.get("/api/shop/tracks/ZZT003").status_code == 200
        response = client.get(path)
        assert response.status_code == 429 and response.headers["Retry-After"] == "1"
        assert response.headers["Cache-Control"] == "no-store"

    @pytest.mark.parametrize("caller,headers,visitor", [
        ("127.0.0.1", {"x-real-ip": "203.0.113.1"}, "203.0.113.1"),
        ("127.0.0.1", {"x-real-ip": "203.0.113.1", "x-forwarded-for": "203.0.113.1, 198.51.100.9"},
         "203.0.113.1"),
        ("198.51.100.4", {"x-real-ip": "203.0.113.1", "x-forwarded-for": "203.0.113.1"}, "198.51.100.4"),
        ("127.0.0.1", {"x-real-ip": "2001:db8::1:2"}, "2001:db8::/64"),
        ("127.0.0.1", {"x-real-ip": "::ffff:203.0.113.1"}, "203.0.113.1"),
        ("127.0.0.1", {"x-real-ip": "x" * 5000}, "unknown"),
        ("127.0.0.1", {}, "unknown"),
    ])
    def test_address_of_a_visitor(self, caller, headers, visitor):
        """As the API sees it once uvicorn has read the headers of the proxy."""
        seen = []

        async def api(scope, receive, send):
            seen.append(visitor_address(Request(scope)))

        scope = {"type": "http", "client": (caller, 50000),
                 "headers": [(k.encode(), v.encode()) for k, v in headers.items()]}
        asyncio.run(ProxyHeadersMiddleware(api)(scope, None, None))
        assert seen == [visitor]

    def test_tracks_when_the_shop_is_silent(self, start, fake):
        client = start()
        fake.control({"error": 502})
        response = client.get("/api/shop/tracks/ZZT001")
        assert response.status_code == 503 and response.json() == {"error": "shop_unreachable"}

    def test_old_catalogue(self, start, fake):
        client = start(SHOP_STALE_AFTER="1")
        time.sleep(1.2)
        data = client.get("/api/shop/in-stock").json()
        assert data["stale"] is True and data["total"] == 40 and data["mode"] == "off"
        assert all(r["price"] is None for r in data["items"])
        assert {r["state"] for r in data["items"]} == {"unavailable", "reserve", "preorder", "soon"}
        # A live answer turns the mode on again, but not the old list.
        assert client.get("/api/shop/live?ids=1001").json()["items"][0]["state"] == "buy"
        found = client.get("/api/shop/record/ZZT001").json()
        assert found["mode"] == "on"
        assert (found["record"]["state"], found["record"]["price"]) == ("unavailable", None)
        found = client.get("/api/search?q=ZZT001").json()["records"][0]
        assert (found["state"], found["price"]) == ("unavailable", None)

    def test_old_genre_address_lists_the_records_of_the_new_one(self, start, monkeypatch):
        client = start()
        slug = client.get("/api/shop/record/ZZT001").json()["record"]["genres"][0]
        listed = client.get(f"/api/shop/in-stock?genre={slug}").json()["items"]
        now = map_data.current()
        monkeypatch.setattr(map_data, "current", lambda: replace(now, moved={"an-old-one": slug}))
        assert listed and client.get("/api/shop/in-stock?genre=an-old-one").json()["items"] == listed

    def test_general_search_forgives_a_typing_mistake_in_a_title(self, start):
        client = start()
        found = client.get("/api/search?q=papre+lantrens").json()["records"]
        assert [r["title"] for r in found] == ["Paper Lanterns"]

    def test_live_answer_is_known_by_the_other_routes(self, start, fake):
        client = start()
        fake.control({"sell_out": 1011, "price": {"id": 1012, "amount_minor": 9900}})
        fake.control({"state": {"id": 1008, "state": "buy"}})
        client.get("/api/shop/live?ids=1008,1011,1012")
        listed = {r["id"]: r for r in client.get("/api/shop/in-stock?limit=100").json()["items"]}
        for record in [listed[i] for i in (1008, 1011, 1012)]:
            assert client.get(f"/api/shop/record/{record['sku']}").json()["record"] == record
            found = client.get("/api/search", params={"q": record["sku"]}).json()["records"]
            assert record in found
        assert listed[1008]["state"] == "buy"
        assert listed[1011]["state"] == "sold_out"
        assert (listed[1012]["state"], listed[1012]["price"]["amount_minor"]) == ("buy", 9900)
        assert listed[1013]["price"]["amount_minor"] == 1600

    def test_one_damaged_title_does_not_break_the_answers(self, start, fake):
        broken = json.dumps({"mode": "on", "pages": 1, "total": 1, "items": [{
            "id": 5, "sku": "ZZ5", "title": "Broken \ud83d title", "styles": ["Acid"], "state": "buy",
            "artists": ["\udc00"], "labels": ["L"], "price": {"amount_minor": 900, "currency": "EUR"},
            "image": {"thumb": "https://yoyaku.io/\ud83d.jpg"}}]})
        fake.control({"raw": {"catalogue": broken}})
        client = start(records=1)
        assert client.get("/api/shop/record/ZZ5").json()["record"]["title"] == "Broken title"
        assert client.get("/api/shop/in-stock?q=broken").json()["total"] == 1
        assert len(client.get("/api/search?q=broken").json()["records"]) == 1

    def test_schema(self, start):
        schema = start().app.openapi()  # its address is closed outside development
        paths = {p for p in schema["paths"] if p.startswith("/api/shop/")}
        assert paths == {f"/api/shop/{p}" for p in (
            "status", "genres", "in-stock", "record/{sku}", "records", "live", "tracks/{sku}",
            "clip/{index}/{sku}", "vinyl/{sku}")}
        assert set(schema["components"]["schemas"]["Record"]["properties"]) == RECORD_KEYS
        for path in ("live", "records", "tracks/{sku}", "vinyl/{sku}"):
            assert "503" in schema["paths"][f"/api/shop/{path}"]["get"]["responses"]
        assert "records" in schema["components"]["schemas"]["SearchResult"]["properties"]


class TestMerchandise:
    def test_only_music_is_listed(self, start, fake):
        for n, (sku, title, styles, has_audio) in enumerate([
            ("ZZSHIRT", "First Light T-shirt", [], False),
            ("ZZMAT", "First Light Slipmat", ["Merchandising"], False),
            ("ZZNEW", "First Light, untagged", [], True),
            ("ZZOLD", "First Light, silent", ["Folk"], False),
        ], 2001):
            fake.records[n] = {**fake.records[1001], "id": n, "sku": sku, "title": title,
                               "styles": styles, "has_audio": has_audio}
        client = start(records=42)
        music = {"ZZT001", "ZZNEW", "ZZOLD"}
        listed = client.get("/api/shop/in-stock?q=first light").json()
        assert listed["total"] == 3 and {r["sku"] for r in listed["items"]} == music
        found = client.get("/api/search?q=first light").json()["records"]
        assert {r["sku"] for r in found} == music
        assert client.get("/api/shop/genres").json()["unplaced"] == 3
        for sku in ("ZZSHIRT", "ZZMAT"):
            assert client.get(f"/api/shop/record/{sku}").status_code == 404
            assert client.get(f"/api/shop/tracks/{sku}").status_code == 404
        assert not fake.calls_to("audio")


class TestGeneralSearch:
    def test_deep_house(self, start):
        data = start().get("/api/search?q=deep house").json()
        assert data["genres"][0]["name"] == "Deep House"
        assert data["query"] == "deep house" and data["count"] == len(data["genres"])
        assert set(data) == {"query", "count", "genres", "records", "more_records"}

    def test_records(self, start):
        client = start()
        for q in ("bjorn akerfalt", "ZZT-002", "zzt 002", "cafe lointain"):
            assert client.get("/api/search", params={"q": q}).json()["records"][0]["id"] == 1002
        found = client.get("/api/search?q=invented").json()
        assert len(found["records"]) == 29 and set(found["records"][0]) == RECORD_KEYS
        assert not found["more_records"]

    def test_more_records_than_shown(self, start, fake):
        for n in range(2001, 2061):
            fake.records[n] = {**fake.records[1001], "id": n, "sku": f"ZZM{n}", "title": f"Many {n}"}
        found = start(records=100).get("/api/search?q=many").json()
        assert len(found["records"]) == 50 and found["more_records"]

    def test_length_of_the_text(self, start):
        client = start()
        for path in ("/api/search", "/api/search/unified"):
            assert client.get(path, params={"q": "a" * 100}).status_code == 200
            assert client.get(path, params={"q": "a" * 101}).status_code == 422

    @pytest.mark.parametrize("q", ["d&b", "dnb", "D'n'B", "drum & bass", "Drum n Bass"])
    def test_drum_and_bass(self, start, q):
        genres = start().get("/api/search", params={"q": q}).json()["genres"]
        assert genres[0]["name"] == "Drum & Bass" and {g["scene"] for g in genres} == {"Breaks, Drum & Bass"}

    def test_short_text_starts_a_word(self, start):
        client = start()
        names = [g["name"] for g in client.get("/api/search", params={"q": "r&b"}).json()["genres"]]
        assert names[0] == "R&B" and "Full On" not in names
        names = [g["name"] for g in client.get("/api/search?q=dub").json()["genres"]]
        assert {"Dub", "Dub Techno", "Dubstep"} <= set(names)

    def test_unified_ranking(self, start):
        data = start().get("/api/search/unified?q=deep house").json()
        assert data["genres"][0]["name"] == "Deep House"


class TestPretendShop:
    """The browser tests rely on this page, so it is checked here."""

    def test_handoff_page(self, server, fake):
        import httpx

        fake.control({"sell_out": 1002})
        page = httpx.get(f"{server.url}/?world_add=1001,1002").text
        assert 'data-testid="handoff-ids">1001,1002<' in page
        assert 'data-id="1001" data-result="accepted"' in page
        assert 'data-id="1002" data-result="refused"' in page
        fake.control({"mode": "preview"})
        assert 'data-result="refused"' in httpx.get(f"{server.url}/?world_add=1001").text
        assert 'data-result="accepted"' in httpx.get(
            f"{server.url}/?world_add=1001&world_key={fake.key}").text
        assert [h["ids"] for h in httpx.get(f"{server.url}/__control").json()["handoffs"]] == [
            [1001, 1002], [1001], [1001]]
        httpx.post(f"{server.url}/__control", json={"reset": True})
        assert fake.handoffs == [] and fake.mode == "on"
