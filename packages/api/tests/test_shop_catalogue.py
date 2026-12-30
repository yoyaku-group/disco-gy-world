"""Shop catalogue: what happens when the shop is silent, cut short, or wrong."""

import asyncio
import gzip
import json
import logging
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from packages.api.shop.catalogue import BadCursor, Catalogue
from packages.api.shop.config import ShopSettings, own_mode
from packages.api.shop.records import clean_record, is_music
from packages.api.shop.service import Shop
from packages.api.tests.fake_shop import RunningShop


@pytest.fixture(scope="module")
def server():
    with RunningShop() as running:
        yield running


@pytest.fixture
def fake(server):
    server.shop.reset()
    return server.shop


@pytest.fixture
def settings(server, tmp_path):
    def make(**changes):
        values = {
            "enabled": True, "base_url": server.url, "snapshot": tmp_path / "shop.json",
            "tracks_ahead": 0,  # only the readings
        }
        return ShopSettings(**{**values, **changes})
    return make


@pytest.fixture(autouse=True)
def small_pages(monkeypatch):
    # 40 invented records on 4 pages.
    monkeypatch.setattr("packages.api.shop.catalogue.PER_PAGE", 10)


def with_shop(settings, scenario):
    async def run():
        shop = Shop(settings)
        shop.catalogue.load()
        try:
            return await scenario(shop)
        finally:
            await shop.stop()
    return asyncio.run(run())


async def until(condition) -> None:
    """Wait for an event, not for a time: a busy machine can be slow."""
    async with asyncio.timeout(90):
        while not condition():
            await asyncio.sleep(0.01)


class TestFailedReading:
    def test_error_in_the_middle_keeps_the_good_catalogue(self, fake, settings):
        async def scenario(shop):
            assert await shop.catalogue.refresh()
            good = shop.catalogue.current
            fake.control({"error_page": 3})
            assert not await shop.catalogue.refresh()
            assert shop.catalogue.current is good
            assert len(good) == 40

        with_shop(settings(), scenario)

    def test_error_in_the_middle_of_the_first_reading_shows_nothing(self, fake, settings):
        async def scenario(shop):
            fake.control({"error_page": 3})
            assert not await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 0
            assert not shop.settings.snapshot.exists()

        with_shop(settings(), scenario)

    def test_far_fewer_records_is_refused_and_logged(self, fake, settings, caplog):
        async def scenario(shop):
            assert await shop.catalogue.refresh()
            fake.control({"short": 0.59})
            assert not await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 40
            assert "refused: 23 records after 40" in caplog.text
            fake.control({"short": 0.6})
            assert await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 24

        with_shop(settings(), scenario)

    def test_empty_answer_never_empties_the_site(self, fake, settings):
        async def scenario(shop):
            assert await shop.catalogue.refresh()
            fake.control({"short": 0})
            assert not await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 40

        with_shop(settings(), scenario)

    def test_refusal_survives_a_restart(self, fake, settings):
        async def read(shop):
            return await shop.catalogue.refresh(), len(shop.catalogue.current)

        assert with_shop(settings(), read) == (True, 40)
        fake.control({"short": 0.2})
        assert with_shop(settings(), read) == (False, 40)

    def test_slow_shop_is_given_up(self, fake, settings):
        async def scenario(shop):
            fake.control({"delay": 5})
            started = time.monotonic()
            assert not await shop.catalogue.refresh()
            assert time.monotonic() - started < 3

        with_shop(settings(page_timeout=0.3), scenario)

    @pytest.mark.parametrize("answer", [
        [], {}, {"items": None}, {"items": [], "pages": 3, "total": 30},
        {"items": [{"id": 1, "sku": "A"}], "pages": 1, "total": 50},
        {"items": {}, "pages": "1", "total": 0},
    ])
    def test_nonsense_is_not_a_catalogue(self, fake, settings, monkeypatch, answer):
        async def scenario(shop):
            assert await shop.catalogue.refresh()

            async def nonsense(*_args):
                return answer
            monkeypatch.setattr(shop._http, "get_json", nonsense)
            assert not await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 40

        with_shop(settings(), scenario)

    def test_routes_not_online_yet_is_quiet(self, fake, settings, caplog):
        caplog.set_level(logging.INFO, logger="packages.api.shop")
        fake.control({"published": False})

        async def scenario(shop):
            for _ in range(5):
                assert not await shop.catalogue.refresh()
            assert shop.catalogue.shop_mode == "off"
            assert len(shop.catalogue.current) == 0
            ours = [r for r in caplog.records if r.name.startswith("packages.api.shop")]
            assert len(ours) == 1
            assert ours[0].levelno == logging.INFO

        with_shop(settings(), scenario)

    def test_same_failure_is_logged_once_then_the_recovery(self, fake, settings, caplog):
        async def scenario(shop):
            fake.control({"error": 500})
            for _ in range(4):
                await shop.catalogue.refresh()
            fake.control({"error": None})
            await shop.catalogue.refresh()
            await shop.catalogue.refresh()
            lines = [r.getMessage() for r in caplog.records
                     if r.name.startswith("packages.api.shop")]
            assert len(lines) == 2
            assert "HTTP 500" in lines[0] and "updated again" in lines[1]

        with_shop(settings(), scenario)


    def test_answer_too_large_is_given_up(self, fake, settings):
        async def scenario(shop):
            assert await shop.catalogue.refresh()
            for zipped, body in ((False, b" " * 6_000_000), (True, gzip.compress(b" " * 90_000_000))):
                fake.control({"raw": {"catalogue": body}, "zipped": zipped})
                assert not await shop.catalogue.refresh()
                assert shop.catalogue._said == "answer too large"
            assert len(shop.catalogue.current) == 40
            good = {"mode": "on", "pages": 1, "total": 1, "items": [{
                "id": 1, "sku": "Z", "state": "buy", "has_audio": True,
                "price": {"amount_minor": 1, "currency": "EUR"}}]}
            fake.control({"raw": {"catalogue": gzip.compress(json.dumps(good).encode())}})
            assert await shop.catalogue.refresh() and len(shop.catalogue.current) == 1

        with_shop(settings(min_ratio=0), scenario)

    def test_the_loop_survives_any_error(self, fake, settings, monkeypatch, caplog):
        async def scenario(shop):
            shop.start()
            await until(lambda: len(shop.catalogue.current) == 40)
            save, broken = shop.catalogue._save, []

            def surprise():
                broken.append(1)
                raise RuntimeError("surprise")
            monkeypatch.setattr(shop.catalogue, "_save", surprise)
            await until(lambda: broken)
            monkeypatch.setattr(shop.catalogue, "_save", save)
            fake.control({"sell_out": 1001})
            await until(lambda: len(shop.catalogue.current) == 39)
            assert "surprise" in caplog.text

        with_shop(settings(read_every=0.1), scenario)


class TestGaps:
    """Records missing from a reading, or listed although they are not in stock."""

    def answer(self, monkeypatch, shop, *readings):
        """Each reading: (total announced, ids sent), 10 a page."""
        left = list(readings)

        async def get_json(_path, params, *_limits):
            total, ids = left[0]
            page = params["page"]
            pages = -(-len(ids) // 10)
            if page == pages:
                left.pop(0)
            return {"mode": "on", "pages": pages, "total": total, "items": [
                {"id": n, "sku": f"S{n}" if n < 900 else "?", "state": "buy", "has_audio": True,
                 "price": {"amount_minor": 100, "currency": "EUR"}}
                for n in ids[(page - 1) * 10: page * 10]]}
        monkeypatch.setattr(shop._http, "get_json", get_json)
        return left

    def test_missing_record_is_found_by_a_second_reading(self, settings, monkeypatch, caplog):
        everything = list(range(1, 101))

        async def scenario(shop):
            left = self.answer(
                monkeypatch, shop, (100, everything[:20] + everything[21:]), (100, everything))
            assert await shop.catalogue.refresh() and not left
            assert len(shop.catalogue.current) == 100 and not caplog.records

        with_shop(settings(), scenario)

    def test_two_readings_complete_each_other(self, settings, monkeypatch, caplog):
        everything = list(range(1, 101))

        async def scenario(shop):
            self.answer(monkeypatch, shop, (100, everything[:-1]), (100, everything[1:]))
            assert await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 100 and not caplog.records

        with_shop(settings(), scenario)

    def test_what_stays_missing_is_logged_once(self, settings, monkeypatch, caplog):
        async def scenario(shop):
            reading = (100, [*range(1, 98), 900, 901])  # one absent, two unreadable
            self.answer(monkeypatch, shop, *[reading] * 4)
            assert await shop.catalogue.refresh() and await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 97
            assert [r.getMessage() for r in caplog.records] == [
                "shop catalogue: of 100 records, 1 were not sent and 2 are unreadable"]

        with_shop(settings(), scenario)

    def test_records_that_are_not_in_stock_are_not_counted(self, fake, settings):
        fake.control({"price": {"id": 1001, "amount_minor": 0}})
        fake.control({"price": {"id": 1002, "amount_minor": -5}})
        fake.records[1003]["price"] = None

        async def scenario(shop):
            await shop.catalogue.refresh()
            catalogue = shop.catalogue.current
            assert len(catalogue) == 37 and not {1001, 1002, 1003} & set(catalogue.by_id)
            assert catalogue.by_id[1008]["state"] == "unavailable", "held for somebody: listed"

        with_shop(settings(), scenario)


class TestSnapshot:
    def test_restart_with_a_silent_shop(self, fake, settings):
        async def read(shop):
            await shop.catalogue.refresh()

        with_shop(settings(), read)
        fake.control({"error": 503})

        async def after(shop):
            before = dict(shop.catalogue.current.by_id)
            assert not await shop.catalogue.refresh()
            assert len(before) == 40 and shop.catalogue.current.by_id == before
            assert not shop.catalogue.stale
            assert shop.catalogue.shop_mode == "on"

        with_shop(settings(), after)

    @pytest.mark.parametrize("content", [
        "", "{", "[]", "null", '{"version": 1}',
        '{"version": 99, "shop": "x", "updated_at": 1, "mode": "on", "mode_at": 1, "records": []}',
        "[" * 200_000,
    ], ids=range(7))
    def test_damaged_file_counts_as_no_file(self, fake, settings, content):
        chosen = settings()
        chosen.snapshot.write_text(content)

        async def scenario(shop):
            assert len(shop.catalogue.current) == 0
            assert shop.catalogue.shop_mode == "off"
            assert await shop.catalogue.refresh()

        with_shop(chosen, scenario)
        assert len(json.loads(chosen.snapshot.read_text())["records"]) == 40

    @pytest.mark.parametrize("field", ["updated_at", "mode_at"])
    @pytest.mark.parametrize("date", [
        "NaN", "Infinity", "-Infinity", "1" + "0" * 400, "4e9", "-1", "-1e11", "-1e300"])
    def test_impossible_date_counts_as_no_file(self, fake, settings, field, date):
        chosen = settings()
        dates = {"updated_at": "1", "mode_at": "1", field: date}
        chosen.snapshot.write_text(
            f'{{"version": 1, "shop": "{chosen.base_url}", "updated_at": {dates["updated_at"]}, "mode": "on",'
            f' "mode_at": {dates["mode_at"]}, "records": []}}')

        async def scenario(shop):
            assert shop.catalogue.age is None and shop.catalogue.current.updated_at is None

        with_shop(chosen, scenario)

    def test_what_the_live_check_heard_survives_a_restart(self, fake, settings):
        def shown(shop, record_id):
            record = shop.show([shop.catalogue.current.by_id[record_id]])[0]
            return record["state"], record["price"] and record["price"]["amount_minor"]

        async def hear(shop):
            await shop.catalogue.refresh()
            fake.control({"sell_out": 1001, "price": {"id": 1002, "amount_minor": 777}})
            await shop.live.check([1001, 1002, 1003], shop.catalogue.current.by_id)
            # Written at once: the process may not be asked to stop.
            await until(lambda: "777" in shop.settings.snapshot.read_text())

        with_shop(settings(), hear)
        fake.control({"error": 500})

        async def after(shop):
            assert shown(shop, 1001) == ("sold_out", 1000)
            assert shown(shop, 1002) == ("buy", 777)
            assert shown(shop, 1003) == ("buy", 1100)
            assert set(shop.catalogue.heard) == {1001, 1002}, "only what differs is kept"
            # A later reading has the last word.
            fake.control({"error": None, "state": {"id": 1001, "state": "buy"}})
            assert await shop.catalogue.refresh()
            assert shown(shop, 1001)[0] == "buy" and not shop.catalogue.heard

        with_shop(settings(), after)

    def test_shop_that_closes_the_sales_stays_closed_after_a_restart(self, fake, settings):
        async def hear(shop):
            await shop.catalogue.refresh()
            fake.control({"mode": "off"})
            await shop.live.check([1001], shop.catalogue.current.by_id)
            await until(lambda: json.loads(shop.settings.snapshot.read_text())["mode"] == "off")

        with_shop(settings(), hear)

        async def after(shop):
            assert shop.catalogue.shop_mode == "off" == shop.catalogue.last_mode

        with_shop(settings(), after)

    def test_records_without_an_excerpt_are_known_after_a_restart(self, fake, settings):
        def silent(shop):
            return [r["sku"] for r in shop.show(shop.catalogue.current.records)
                    if not r["has_audio"] and int(r["id"]) % 4 != 0]

        async def ask(shop):
            await shop.catalogue.refresh()
            assert silent(shop) == []
            await shop.tracks.of("9/Z", "visitor")
            await shop.catalogue.refresh()

        with_shop(settings(), ask)

        async def after(shop):
            assert silent(shop) == ["9/Z"]
            assert 0 <= time.monotonic() - shop.catalogue.silent["9/Z"] < 60, "as old as it is"
            # Sold: nothing is remembered about it.
            fake.control({"sell_out": 1010})
            await shop.catalogue.refresh()
            assert shop.catalogue.silent == {}

        with_shop(settings(), after)

    def test_with_another_server_allowed_a_silent_record_is_asked_again(self, fake, settings):
        async def ask(shop):
            await shop.catalogue.refresh()
            await shop.tracks.of("9/Z", "visitor")

        async def silent(shop):
            return list(shop.catalogue.silent)

        with_shop(settings(), ask)
        assert with_shop(settings(), silent) == ["9/Z"]
        assert with_shop(settings(audio_suppliers=frozenset(["supplier.invalid"])), silent) == []

    @pytest.mark.parametrize("saved", [
        None, [], ["9/Z"], {"9/Z": "no"}, {"9/Z": None}, {"9/Z": -1}, {"9/Z": 4e9}, {"NOPE": 1},
        {"9/Z": 10**400}, {"9/Z": float("nan")}, "absent",
    ], ids=range(11))
    def test_damaged_memory_of_the_excerpts(self, fake, settings, saved):
        async def read(shop):
            await shop.catalogue.refresh()

        with_shop(settings(), read)
        chosen = settings()
        data = {**json.loads(chosen.snapshot.read_text()), "silent": saved}
        if saved == "absent":  # a file written before this was remembered
            del data["silent"]
        chosen.snapshot.write_text(json.dumps(data))

        async def scenario(shop):
            assert len(shop.catalogue.current) == 40 and shop.catalogue.silent == {}

        with_shop(chosen, scenario)

    @pytest.mark.parametrize("heard", [
        None, [], {"x": []}, {"1001": "no"}, {"1001": [1]}, {"1001": [-1, "buy", None]},
        {"1001": [1, "buy", {"amount_minor": -5, "currency": "EUR"}]},
    ])
    def test_damaged_memory_of_the_live_check(self, fake, settings, heard):
        async def read(shop):
            await shop.catalogue.refresh()

        with_shop(settings(), read)
        chosen = settings()
        data = json.loads(chosen.snapshot.read_text())
        chosen.snapshot.write_text(json.dumps({**data, "heard": heard}))

        async def after(shop):
            assert len(shop.catalogue.current) == 40
            record = shop.show([shop.catalogue.current.by_id[1001]])[0]
            assert record["price"] is None or record["price"]["amount_minor"] == 1000
            assert record["state"] in ("buy", "unavailable")

        with_shop(chosen, after)

    def test_two_processes_writing_together(self, fake, settings, monkeypatch):
        async def scenario(shop):
            await shop.catalogue.refresh()
            other = Shop(shop.settings)
            await other.catalogue.refresh()
            both = threading.Barrier(2, timeout=20)  # neither moves its file before the other wrote
            monkeypatch.setattr(os, "fsync", lambda _fd: both.wait())
            with ThreadPoolExecutor(2) as pool:
                list(pool.map(lambda s: s.catalogue._save(), (shop, other)))
            await other.stop()
            assert shop.catalogue._disk_ok and other.catalogue._disk_ok
            assert len(json.loads(shop.settings.snapshot.read_text())["records"]) == 40
            assert [p.name for p in shop.settings.snapshot.parent.iterdir()] == ["shop.json"]

        with_shop(settings(), scenario)

    def test_file_of_another_shop_is_ignored(self, fake, settings):
        async def read(shop):
            await shop.catalogue.refresh()

        with_shop(settings(), read)

        async def scenario(shop):
            assert len(shop.catalogue.current) == 0

        with_shop(settings(base_url="https://yoyaku.io"), scenario)

    def test_disk_that_refuses_does_not_stop_the_catalogue(self, fake, settings, tmp_path, caplog):
        (tmp_path / "file").write_text("not a folder")

        async def scenario(shop):
            assert await shop.catalogue.refresh()
            assert await shop.catalogue.refresh()
            assert len(shop.catalogue.current) == 40
            assert caplog.text.count("snapshot not written") == 1

        with_shop(settings(snapshot=tmp_path / "file" / "shop.json"), scenario)

    def test_crash_while_writing_leaves_the_old_file(self, fake, settings, monkeypatch):
        async def scenario(shop):
            await shop.catalogue.refresh()
            before = shop.settings.snapshot.read_bytes()
            monkeypatch.setattr(os, "fsync", lambda _fd: (_ for _ in ()).throw(OSError("disk")))
            fake.control({"sell_out": 1001})
            await shop.catalogue.refresh()
            assert shop.settings.snapshot.read_bytes() == before
            assert len(list(shop.settings.snapshot.parent.iterdir())) == 1, "nothing left behind"
            assert shop.catalogue.current.find("ZZT001") is None

        with_shop(settings(), scenario)


class TestFreshness:
    def test_sold_out_record_disappears_at_the_next_reading(self, fake, settings):
        async def scenario(shop):
            await shop.catalogue.refresh()
            assert shop.catalogue.current.find("ZZT001")
            fake.control({"sell_out": 1001})
            await shop.catalogue.refresh()
            assert shop.catalogue.current.find("ZZT001") is None
            assert len(shop.catalogue.current) == 39

        with_shop(settings(), scenario)

    def test_old_catalogue_gives_no_price_and_no_mode(self, fake, settings):
        async def scenario(shop):
            await shop.catalogue.refresh()
            records = shop.catalogue.current.records
            assert shop.show(records)[0]["price"]
            shop.catalogue._read_at -= 3601
            shop.catalogue._mode_at -= 3601
            assert shop.catalogue.stale
            assert all(r["price"] is None and r["state"] != "buy" for r in shop.show(records))
            assert records[0]["price"], "the stored record itself is not modified"
            assert shop.catalogue.shop_mode == "off"

        with_shop(settings(), scenario)

    def test_clock_of_the_machine_that_jumps(self, fake, settings, monkeypatch):
        async def scenario(shop):
            await shop.catalogue.refresh()
            real = time.time
            for jump in (-5 * 3600, 5 * 3600):
                monkeypatch.setattr(time, "time", lambda: real() + jump)
                assert shop.catalogue.age < 5 and not shop.catalogue.stale
            monkeypatch.setattr(time, "time", lambda: real() - 5 * 3600)
            shop.catalogue._read_at -= 3601
            shop.catalogue._mode_at -= 3601
            assert shop.catalogue.stale and shop.catalogue.shop_mode == "off"

        with_shop(settings(), scenario)

    def test_old_copy_keeps_its_own_age(self, fake, settings):
        async def scenario(shop):
            fake.control({"written": 5000})
            await shop.catalogue.refresh()
            assert 4990 < shop.catalogue.age < 5010 and shop.catalogue.stale
            assert 4990 < time.time() - shop.catalogue.current.updated_at < 5010
            assert shop.catalogue.shop_mode == "off", "an old copy does not open the sales"
            for written in (30, -5000):  # clocks that differ a little, a date in the future
                fake.control({"written": written})
                await shop.catalogue.refresh()
                assert shop.catalogue.age < 5 and shop.catalogue.shop_mode == "on"

        with_shop(settings(), scenario)

    def test_live_answer_holds_until_a_reading_that_started_after_it(self, fake, settings):
        async def scenario(shop):
            await shop.catalogue.refresh()

            def state(record_id):
                return shop.show([shop.catalogue.current.by_id[record_id]])[0]["state"]
            fake.control({"state": {"id": 1001, "state": "unavailable", "reason": "held"}})
            await shop.live.check([1001, 99], shop.catalogue.current.by_id)
            assert state(1001) == "unavailable" and state(1002) == "buy"
            assert set(shop.catalogue.heard) == {1001}, "only records of the catalogue"

            # Asked while a reading was on its last pages: the first page is older.
            fake.control({"state": {"id": 1001, "state": "buy"}, "delay": 0.1})
            before = len(fake.calls)
            reading = asyncio.create_task(shop.catalogue.refresh())
            await until(lambda: len(fake.calls) == before + 2)
            fake.control({"state": {"id": 1001, "state": "unavailable", "reason": "held"}})
            shop.live._slots.clear()
            await shop.live.check([1001], shop.catalogue.current.by_id)
            assert await reading
            assert shop.catalogue.current.by_id[1001]["state"] == "buy"
            assert state(1001) == "unavailable"

            fake.control({"state": {"id": 1001, "state": "buy"}, "delay": 0})
            await shop.catalogue.refresh()
            assert state(1001) == "buy" and not shop.catalogue.heard

        with_shop(settings(live_gap=0), scenario)

    def test_loop_reads_again_by_itself_and_stops_cleanly(self, fake, settings):
        async def scenario(shop):
            shop.start()
            await until(lambda: len(fake.calls_to("catalogue")) >= 8)
            assert fake.most_busy == 1, "one page at a time"
            await shop.stop()
            count = len(fake.calls)
            await asyncio.sleep(0.4)
            assert len(fake.calls) == count

        with_shop(settings(read_every=0.2), scenario)

    def test_restart_with_a_recent_file_does_not_read_again_at_once(self, fake, settings):
        async def read(shop):
            await shop.catalogue.refresh()

        with_shop(settings(), read)
        fake.reset()

        async def scenario(shop):
            shop.start()
            await asyncio.sleep(0.3)
            assert fake.calls == []

        with_shop(settings(), scenario)

    def test_user_agent(self, fake, settings):
        async def scenario(shop):
            await shop.catalogue.refresh()
            assert {c["agent"] for c in fake.calls} == {
                "YOYAKU-World/1.0 (+https://world.yoyaku.io)"
            }

        with_shop(settings(), scenario)


class TestCleaning:
    SETTINGS = ShopSettings(enabled=True)
    GOOD = {
        "id": 7, "sku": "ZZ/7 X", "title": "Fish &amp; Chips", "artists": ["A"], "labels": ["L"],
        "styles": ["Drum &amp; Bass"], "format": '12"', "state": "buy",
        "price": {"amount_minor": 1290, "currency": "EUR"},
        "url": "https://yoyaku.io/release/zz7/",
        "image": {"thumb": "https://yoyaku.io/a.jpg", "large": "https://yoyaku.io/b.jpg"},
        "added_at": "2026-12-20", "has_audio": True,
    }

    def clean(self, **changes):
        return clean_record({**self.GOOD, **changes}, self.SETTINGS)

    def test_exact_edition_link(self, tmp_path, monkeypatch):
        path = tmp_path / "edition-links.json"
        path.write_text('{"7":{"sku":"ZZ/7 X","discogs_id":12,"year":1998,"state":"sold_out"}}')
        monkeypatch.setenv("WORLD_EDITION_LINKS", str(path))
        assert self.clean()["discogs_id"] == 12 and self.clean()["year"] == 1998
        assert self.clean()["state"] == "buy"
        assert "discogs_id" not in self.clean(sku="another")
        assert "discogs_id" not in self.clean(discogs_id=None)
        assert self.clean(discogs_id=42)["discogs_id"] == 42

    @pytest.mark.parametrize("changes", [
        {"id": "7"}, {"id": True}, {"id": 0}, {"id": None}, {"sku": ""}, {"sku": None},
        {"sku": "../x"}, {"sku": "a?b"}, {"sku": "a%2fb"}, {"sku": "a\nb"}, {"sku": "a" * 65},
    ])
    def test_unidentifiable_item_is_left_out(self, changes):
        assert self.clean(**changes) is None

    @pytest.mark.parametrize("price", [
        None, 12, {"amount_minor": 0, "currency": "EUR"}, {"amount_minor": "1290", "currency": "EUR"},
        {"amount_minor": 12.9, "currency": "EUR"}, {"amount_minor": 1290},
    ])
    def test_doubtful_price_is_no_price_and_no_sale(self, price):
        record = self.clean(price=price)
        assert record["price"] is None and record["state"] == "unavailable"

    def test_unknown_state_is_not_on_sale(self):
        assert self.clean(state="maybe")["state"] == "unavailable"

    @pytest.mark.parametrize("url", [
        "javascript:alert(1)", "https://elsewhere.invalid/x", "http://yoyaku.io/x",
        "https://yoyaku.io.elsewhere.invalid/", "https://yoyaku.io@elsewhere.invalid/", None,
        "https://[broken",
    ])
    def test_foreign_address_is_replaced(self, url):
        record = self.clean(url=url, image={"thumb": url, "large": url})
        assert record["url"] == "https://yoyaku.io/"
        assert record["image"] == {"thumb": None, "large": None}

    def test_good_item(self):
        assert self.clean() == {
            **self.GOOD, "title": "Fish & Chips", "styles": ["Drum & Bass"],
            "genres": ["drumandbass"],
        }

    @pytest.mark.parametrize("sent,shown", [
        ("A &amp; B &#39;C&#x27;", "A & B 'C'"), ("Love&not Hate", "Love&not Hate"),
        ("R&reg", "R&reg"), ("AT&T; X", "AT&T; X"), ("Half \ud83d emoji", "Half emoji"), ("Rone \u200e", "Rone"),
        ("Whole \U0001f600", "Whole \U0001f600"), ("&#xd83d;", "\ufffd"),
    ])
    def test_text(self, sent, shown):
        assert self.clean(title=sent)["title"] == shown


class TestOnlyRecords:
    """The shop lists other things with its records."""

    def music(self, **changes):
        record = clean_record({**TestCleaning.GOOD, "has_audio": False, **changes}, TestCleaning.SETTINGS)
        return is_music(record)

    @pytest.mark.parametrize("changes", [
        {"artists": [], "labels": [], "styles": ["Breakbeat", "Hardcore"]},  # a sticker sold as "record"
        {"styles": ["Merchandising"]},
        {"sku": "CYN080", "has_audio": True},  # a T-shirt sold with tracks
    ])
    def test_not_a_record(self, changes):
        assert not self.music(**changes)

    @pytest.mark.parametrize("changes", [
        {}, {"artists": []}, {"labels": []}, {"artists": [], "labels": [], "has_audio": True},
        {"sku": "CYN081"},
    ])
    def test_a_record(self, changes):
        assert self.music(**changes)


class TestTypedNumber:
    """Two references that differ by a sign only are two records."""

    def test_the_number_as_written_comes_first(self):
        catalogue = Catalogue([clean_record({
            "id": n, "sku": sku, "title": "Twin", "labels": ["L"], "state": "buy",
            "price": {"amount_minor": 1000, "currency": "EUR"}, "added_at": day, "styles": ["Acid"],
        }, ShopSettings()) for n, sku, day in (
            (1, "FS007", "2026-12-01"), (2, "FS-007", "2026-12-02"), (3, "FS 007", "2026-11-01"),
            (4, "FS0071", "2026-12-20"))], time.time())
        for typed in ("FS007", "FS-007", "fs 007", " fs-007 "):
            found = [r["sku"] for r in catalogue.search(typed, 10)]
            assert found[0].casefold() == typed.strip().casefold()
            assert set(found[:3]) == {"FS007", "FS-007", "FS 007"} and found[3] == "FS0071"


class TestPages:
    def catalogue(self, count=25):
        return Catalogue([
            clean_record({
                "id": n, "sku": f"S{n}", "title": f"T{n}", "state": "buy" if n % 5 else "soon",
                "price": {"amount_minor": 1000 + (n % 4) * 100, "currency": "EUR"} if n % 5 else None,
                "added_at": f"2026-12-{n % 9 + 1:02d}", "styles": ["Acid"] if n % 2 else [],
            }, ShopSettings()) for n in range(1, count + 1)
        ], time.time())

    @pytest.mark.parametrize("sort", ["new", "price_asc", "price_desc"])
    def test_pages_cover_everything_once(self, sort):
        catalogue, seen, cursor = self.catalogue(), [], None
        while True:
            total, records, cursor = catalogue.page(None, None, sort, 4, cursor)
            assert total == 25
            seen += records
            if cursor is None:
                break
        assert sorted(r["id"] for r in seen) == list(range(1, 26))
        if sort == "new":
            dates = [r["added_at"] for r in seen]
            assert dates == sorted(dates, reverse=True)
        else:
            prices = [r["price"] and r["price"]["amount_minor"] for r in seen]
            assert prices[-5:] == [None] * 5, "no price: last in both orders"
            assert prices[:-5] == sorted(prices[:-5], reverse=sort == "price_desc")

    @pytest.mark.parametrize("sort", ["new", "price_asc", "price_desc"])
    def test_pages_of_one_state(self, sort):
        catalogue, seen, cursor = self.catalogue(), [], None
        while True:
            total, records, cursor = catalogue.page(None, None, sort, 3, cursor, "buy")
            assert total == 20
            seen += records
            if cursor is None:
                break
        assert len({r["id"] for r in seen}) == len(seen) == 20
        assert {r["state"] for r in seen} == {"buy"}

    def test_list_that_changes_between_two_pages_gives_no_duplicate(self):
        _, first, cursor = self.catalogue(25).page(None, None, "new", 10, None)
        _, second, _ = self.catalogue(40).page(None, None, "new", 40, cursor)
        assert not {r["id"] for r in first} & {r["id"] for r in second}

    @pytest.mark.parametrize("cursor", ["x", "é", "bmV3OjE", "bmV3OmE6Yg", "====", "a" * 99])
    def test_invented_cursor(self, cursor):
        with pytest.raises(BadCursor):
            self.catalogue().page(None, None, "new", 10, cursor)

    def test_cursor_of_another_order(self):
        _, _, cursor = self.catalogue().page(None, None, "new", 10, None)
        with pytest.raises(BadCursor):
            self.catalogue().page(None, None, "price_asc", 10, cursor)

    def test_genre_counts(self):
        catalogue = self.catalogue()
        assert catalogue.genre_counts == {"acid": 10} and catalogue.unplaced == 10
        assert (len(catalogue), catalogue.on_sale) == (25, 20)
        assert catalogue.page("acid", None, "new", 50, None)[0] == 13
        assert catalogue.page("acid", None, "new", 50, None, "buy")[0] == 10
        assert catalogue.page("acid", None, "new", 50, None, "later")[0] == 3
        assert catalogue.page("nowhere", None, "new", 50, None) == (0, [], None)


class TestOwnMode:
    @pytest.fixture(autouse=True)
    def clean_environment(self, monkeypatch):
        monkeypatch.delenv("SHOP_MODE", raising=False)
        monkeypatch.delenv("SHOP_MODE_FILE", raising=False)

    def test_nothing_set_is_off(self):
        assert own_mode() == "off"

    @pytest.mark.parametrize("value,mode", [
        ("", "off"), ("yes", "off"), ("1", "off"), ("on off", "off"), ("on", "on"),
        (" On \n", "on"), ("preview", "preview"), ("off", "off"),
    ])
    def test_words(self, monkeypatch, tmp_path, value, mode):
        monkeypatch.setenv("SHOP_MODE", value)
        assert own_mode() == mode
        monkeypatch.delenv("SHOP_MODE")
        (tmp_path / "mode").write_text(value)
        monkeypatch.setenv("SHOP_MODE_FILE", str(tmp_path / "mode"))
        assert own_mode() == mode

    def test_unreadable_file_is_off_even_if_the_variable_says_on(self, monkeypatch, tmp_path):
        monkeypatch.setenv("SHOP_MODE", "on")
        for path in (tmp_path / "missing", tmp_path):
            monkeypatch.setenv("SHOP_MODE_FILE", str(path))
            assert own_mode() == "off"
        (tmp_path / "binary").write_bytes(b"\xff\xfe\x00on")
        monkeypatch.setenv("SHOP_MODE_FILE", str(tmp_path / "binary"))
        assert own_mode() == "off"

    def test_file_is_read_again_each_time(self, monkeypatch, tmp_path):
        path = tmp_path / "mode"
        monkeypatch.setenv("SHOP_MODE_FILE", str(path))
        for word in ("on", "preview", "off", "on"):
            path.write_text(word)
            assert own_mode() == word


class TestSettings:
    @pytest.fixture(autouse=True)
    def clean_environment(self, monkeypatch):
        for name in list(os.environ):
            if name.startswith("SHOP_"):
                monkeypatch.delenv(name)

    def test_unconfigured_install_never_calls_the_shop(self):
        assert ShopSettings.from_env().enabled is False

    @pytest.mark.parametrize("name,value", [
        ("SHOP_MODE", "off"), ("SHOP_MODE_FILE", "/somewhere"),
        ("SHOP_BASE_URL", "http://127.0.0.1:4601"),
    ])
    def test_any_of_the_three_turns_reading_on(self, monkeypatch, name, value):
        monkeypatch.setenv(name, value)
        assert ShopSettings.from_env().enabled is True

    @pytest.mark.parametrize("url", [
        "http://yoyaku.io", "ftp://yoyaku.io", "yoyaku.io", "https://", "https://a:b@yoyaku.io",
        "https://yoyaku.io:port",
    ])
    def test_unsafe_address_turns_reading_off(self, monkeypatch, url):
        monkeypatch.setenv("SHOP_MODE", "on")
        monkeypatch.setenv("SHOP_BASE_URL", url)
        assert ShopSettings.from_env().enabled is False

    @pytest.mark.parametrize("value", ["abc", "-5", "nan", "1e99"])
    def test_wrong_number_gives_the_default(self, monkeypatch, value):
        monkeypatch.setenv("SHOP_READ_EVERY", value)
        assert ShopSettings.from_env().read_every == 600
