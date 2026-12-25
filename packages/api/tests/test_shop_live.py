"""Live check and audio excerpts: the shop must never be called more than agreed."""

import asyncio
import gzip
import time

import pytest

from packages.api.shop import live as live_module
from packages.api.shop import tracks as tracks_module
from packages.api.shop.config import ShopSettings
from packages.api.shop.service import Shop
from packages.api.shop.tracks import _audio_url, _seconds, read_tracks
from packages.api.shop.upstream import ShopUnreachable
from packages.api.tests.fake_shop import AUDIO_HOST, RunningShop

LISTED = {i: {} for i in range(1, 2000)}


@pytest.fixture(scope="module")
def server():
    with RunningShop() as running:
        yield running


@pytest.fixture
def fake(server):
    server.shop.reset()
    return server.shop


@pytest.fixture
def run(server, tmp_path):
    def run_scenario(scenario, **changes):
        settings = ShopSettings(**{
            "enabled": True, "base_url": server.url, "snapshot": tmp_path / "shop.json",
            "live_gap": 0.01, "audio_hosts": frozenset([AUDIO_HOST]), **changes,
        })

        async def inside():
            shop = Shop(settings)
            try:
                return await scenario(shop)
            finally:
                await shop.stop()
        return asyncio.run(inside())
    return run_scenario


async def refused(shop, *ids) -> bool:
    try:
        await shop.live.check(list(ids), LISTED)
    except ShopUnreachable:
        return True
    return False


class TestLiveFailures:
    def test_five_failures_then_a_pause_then_one_try(self, fake, run, caplog):
        async def scenario(shop):
            fake.control({"error": 500})
            for i in range(1001, 1006):
                assert await refused(shop, i)
            assert len(fake.calls) == 5
            fake.control({"error": None})
            for i in range(1006, 1012):
                assert await refused(shop, i)
            assert len(fake.calls) == 5, "no call during the pause"
            await asyncio.sleep(0.6)
            _, items = await shop.live.check([1012], LISTED)
            assert items[0]["state"] == "buy" and len(fake.calls) == 6
            assert caplog.text.count("failures in a row") == 1

        run(scenario, breaker_pause=0.5)

    def test_still_down_after_the_pause_means_a_new_pause_at_once(self, fake, run):
        async def scenario(shop):
            fake.control({"error": 500})
            for i in range(1001, 1006):
                await refused(shop, i)
            await asyncio.sleep(1.1)
            assert await refused(shop, 1010)
            assert await refused(shop, 1011)
            assert len(fake.calls) == 6

        run(scenario, breaker_pause=1)

    def test_a_success_resets_the_count(self, fake, run):
        async def scenario(shop):
            for start in (1001, 1011, 1021):
                fake.control({"error": 500})
                for i in range(start, start + 4):
                    assert await refused(shop, i)
                fake.control({"error": None})
                assert not await refused(shop, start + 5)

        run(scenario)

    def test_time_limit(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 5})
            started = time.monotonic()
            assert await refused(shop, 1001)
            assert time.monotonic() - started < 2

        run(scenario, live_timeout=0.3)

    def test_default_limits_are_those_of_the_contract(self):
        chosen = ShopSettings()
        assert (chosen.live_memory, chosen.live_timeout) == (10, 4)
        assert (chosen.breaker_failures, chosen.breaker_pause) == (5, 30)
        assert (chosen.read_every, chosen.stale_after, chosen.min_ratio) == (600, 3600, 0.6)
        assert chosen.tracks_memory == 3600

    def test_failed_id_is_not_asked_again_at_once(self, fake, run):
        async def scenario(shop):
            fake.control({"error": 500})
            assert await refused(shop, 1001)
            assert await refused(shop, 1001)
            assert len(fake.calls) == 1

        run(scenario)

    def test_one_visitor_cannot_fill_the_waiting_places(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 0.3})
            async def ask(visitor, first):
                try:
                    await shop.live.check(list(range(first, first + 20)), LISTED, visitor)
                except ShopUnreachable:
                    return "refused"
                return "answered"
            # Two calls under way, then the questions of one visitor wait.
            under_way = [asyncio.create_task(ask(f"early {n}", n * 20 + 1)) for n in range(2)]
            await asyncio.sleep(0.1)
            one = [asyncio.create_task(ask("one", 100 + n * 20)) for n in range(5)]
            await asyncio.sleep(0.01)
            assert sum(shop.live._slots[i].visitor == "one" for i in shop.live._waiting) == 40
            assert await ask("another", 1001 - 20) == "answered"
            assert [await task for task in one] == ["answered"] * 2 + ["refused"] * 3
            assert await asyncio.gather(*under_way) == ["answered"] * 2
            # Places are given back.
            assert await ask("one", 700) == "answered"

        run(scenario, live_memory=0)

    def test_random_ids_cannot_fill_the_queue(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 0.3})
            strangers = [
                asyncio.create_task(refused(shop, *range(n * 20 + 5000, n * 20 + 5020)))
                for n in range(100)
            ]
            await asyncio.sleep(0.05)
            assert not await refused(shop, 1001), "a listed record is still answered"
            assert sum(await asyncio.gather(*strangers)) >= 90
            assert len(fake.calls) <= 6

        run(scenario)

    @pytest.mark.parametrize("answer", [{}, {"items": None}, {"items": {}}, {"items": [], "unknown_ids": 3}])
    def test_nonsense_is_a_failure(self, run, monkeypatch, answer):
        async def scenario(shop):
            async def nonsense(*_args):
                return answer
            monkeypatch.setattr(shop._http, "get_json", nonsense)
            assert await refused(shop, 1001)

        run(scenario)

    def test_old_copy_is_not_an_answer(self, fake, run):
        async def scenario(shop):
            fake.control({"written": 90})
            assert await refused(shop, 1001)
            fake.control({"written": 30})
            assert not await refused(shop, 1002)

        run(scenario)

    @pytest.mark.parametrize("body,zipped", [
        (b"[" * 200_000, False), (b'{"items": [' + b" " * 1_000_000 + b"]}", False),
        (gzip.compress(b'{"items": [' + b" " * 50_000_000 + b"]}"), True),
        (b"not gzip", True), (b"\xff\xfe", False),
    ], ids=["deep", "large", "large once unzipped", "damaged gzip", "not text"])
    def test_answer_that_cannot_be_read(self, fake, run, body, zipped):
        async def scenario(shop):
            fake.control({"raw": {"availability": body, "audio": body}, "zipped": zipped})
            assert await refused(shop, 1001)
            with pytest.raises(ShopUnreachable):
                await shop.tracks.of("ZZT001", "visitor")
            assert shop.tracks._breaker._failures == 1

        run(scenario)

    def test_no_cookie_is_kept(self, fake, run):
        async def scenario(shop):
            fake.control({"cookie": "session=customer1; Path=/"})
            assert not await refused(shop, 1001)
            assert not await refused(shop, 1002)
            await shop.tracks.of("ZZT001", "visitor")
            assert [c["cookie"] for c in fake.calls] == [None] * 3

        run(scenario)

    def test_id_forgotten_by_the_shop_only_fails_that_id(self, run, monkeypatch):
        async def scenario(shop):
            async def partial(*_args):
                return {"mode": "on", "items": [
                    {"id": 1, "sku": "A", "state": "buy", "reason": None,
                     "price": {"amount_minor": 500, "currency": "EUR"}}, "x", {"id": "2"}]}
            monkeypatch.setattr(shop._http, "get_json", partial)
            first, both = await asyncio.gather(refused(shop, 1), refused(shop, 1, 2))
            assert (first, both) == (False, True)

        run(scenario)


class TestLiveSharing:
    def test_fifty_visitors_on_one_record_make_one_call(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 0.2})
            answers = await asyncio.gather(*(shop.live.check([1001], LISTED) for _ in range(50)))
            assert len(fake.calls) == 1
            assert {a[1][0]["price"]["amount_minor"] for a in answers} == {1000}

        run(scenario)

    def test_fifty_visitors_on_fifty_records_make_one_call(self, fake, run):
        async def scenario(shop):
            await asyncio.gather(*(shop.live.check([i], LISTED) for i in range(1001, 1041)))
            assert len(fake.calls) == 1

        run(scenario)

    def test_at_most_fifty_ids_and_two_calls_at_once(self, fake, run, monkeypatch):
        monkeypatch.setattr(live_module, "MAX_WAITING", 1000)

        async def scenario(shop):
            fake.control({"delay": 0.05})
            await asyncio.gather(*(
                shop.live.check(list(range(n, n + 20)), LISTED) for n in range(1, 500, 20)
            ))
            asked = [c["query"].removeprefix("ids=").split(",") for c in fake.calls]
            assert max(map(len, asked)) == 50 and len(asked) == 10
            assert sorted(int(i) for ids in asked for i in ids) == list(range(1, 501))
            assert fake.most_busy <= 2

        run(scenario)

    def test_space_between_calls(self, fake, run):
        async def scenario(shop):
            for i in range(1001, 1005):
                await shop.live.check([i], LISTED)
            times = [c["at"] for c in fake.calls]
            assert all(b - a > 0.15 for a, b in zip(times, times[1:]))

        run(scenario, live_gap=0.2)

    def test_memory_of_an_id(self, fake, run):
        async def scenario(shop):
            await shop.live.check([1001], LISTED)
            fake.control({"price": {"id": 1001, "amount_minor": 7700}})
            _, items = await shop.live.check([1001, 1002], LISTED)
            assert items[0]["price"]["amount_minor"] == 1000
            assert fake.calls[-1]["query"] == "ids=1002", "1001 is not asked again"
            await asyncio.sleep(1.1)
            _, items = await shop.live.check([1001], LISTED)
            assert items[0]["price"]["amount_minor"] == 7700

        run(scenario, live_memory=1)

    def test_visitor_who_leaves_does_not_break_the_others(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 0.2})
            leaving = asyncio.create_task(shop.live.check([1001], LISTED))
            staying = asyncio.create_task(shop.live.check([1001], LISTED))
            await asyncio.sleep(0.1)
            leaving.cancel()
            _, items = await staying
            assert items[0]["state"] == "buy" and len(fake.calls) == 1

        run(scenario)

    def test_states_and_reasons(self, fake, run):
        async def scenario(shop):
            fake.control({"sell_out": 1011})
            _, items = await shop.live.check([1001, 1005, 1006, 1007, 1008, 1011, 99], LISTED)
            assert [(i["state"], i["reason"]) for i in items] == [
                ("buy", None), ("reserve", "reserve"), ("preorder", "preorder"), ("soon", "soon"),
                ("unavailable", "held"), ("sold_out", "sold_out"),
                ("unavailable", "not_purchasable"),
            ]

        run(scenario)

    def test_mode_is_heard_from_the_live_answer(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            assert shop.catalogue.shop_mode == "on"
            fake.control({"mode": "off"})
            await shop.live.check([1001], LISTED)
            assert shop.catalogue.shop_mode == "off"

        run(scenario)


class TestTracks:
    @pytest.mark.parametrize("url", [
        "http://yoyaku.io/a.mp3", "https://elsewhere.invalid/a.mp3", "//yoyaku.io/a.mp3",
        "https://yoyaku.io.elsewhere.invalid/a.mp3", "https://yoyaku.io@elsewhere.invalid/a.mp3",
        "https://user:pw@yoyaku.io/a.mp3", "https://yoyaku.io:8443/a.mp3", "javascript:alert(1)",
        "https://yoyaku.io\\@elsewhere.invalid/a.mp3", "https://yoyaku.io/a b.mp3", "", None, 5,
        "https://other.ams3.digitaloceanspaces.com/a.mp3", "https://[x/a.mp3",
    ])
    def test_refused_address(self, url):
        assert _audio_url(url, ShopSettings().audio_hosts) is None

    def test_accepted_address(self):
        hosts = ShopSettings().audio_hosts
        cdn = "https://yydistribution.ams3.cdn.digitaloceanspaces.com/yyplayer/mp3/x_A1.mp3"
        assert _audio_url("https://yoyaku.io/a.mp3", hosts) == "https://yoyaku.io/a.mp3"
        assert _audio_url(cdn, hosts) == cdn
        assert _audio_url(cdn.replace(".cdn.", "."), hosts) == cdn, "storage address -> CDN"

    @pytest.mark.parametrize("value,seconds", [
        ("7:53", 473), ("1:02:03", 3723), ("122", 122), (122, 122), (None, None), ("", None),
        ("0:00", None), ("x", None), ("1:99", None), (True, None), (float("inf"), None),
    ])
    def test_duration(self, value, seconds):
        assert _seconds(value) == seconds

    def test_at_most_twenty(self):
        rows = [{"title": f"t{n}", "preview_url": "https://yoyaku.io/a.mp3"} for n in range(35)]
        assert len(read_tracks({"tracks": rows}, frozenset(["yoyaku.io"]))) == 20

    def test_nonsense_in_the_list_gives_no_track(self):
        broken = {"preview_url": "https://yoyaku.io/\ud83d.mp3"}
        assert read_tracks({"tracks": ["x", None, {}, broken]}, frozenset(["yoyaku.io"])) == []

    @pytest.mark.parametrize("data", [{}, {"tracks": None}, {"code": "internal_server_error"}])
    def test_answer_without_a_list_is_a_failure(self, data):
        with pytest.raises(ShopUnreachable):
            read_tracks(data, frozenset(["yoyaku.io"]))

    def test_error_sent_as_a_success_is_not_remembered(self, fake, run):
        async def scenario(shop):
            fake.control({"raw": {"audio": '{"code": "internal_server_error"}'}})
            with pytest.raises(ShopUnreachable):
                await shop.tracks.of("ZZT001", "visitor")
            fake.control({"raw": {}})
            assert len(await shop.tracks.of("ZZT001", "visitor")) == 2

        run(scenario)

    def test_not_found_is_remembered_a_few_minutes_only(self, fake, run):
        async def scenario(shop):
            assert await shop.tracks.of("9/Z", "visitor") == []
            await shop.tracks.of("ZZT001", "visitor")
            left = {k: v[0] - time.monotonic() for k, v in shop.tracks._known.items()}
            assert left["9/Z"] <= 300 < 3500 < left["ZZT001"]

        run(scenario)

    def test_only_safe_tracks_then_one_hour_of_memory(self, fake, run):
        async def scenario(shop):
            answers = await asyncio.gather(*(shop.tracks.of("ZZT001", "visitor") for _ in range(50)))
            assert answers[0] == [
                {"title": "A1 Opening", "url": f"https://{AUDIO_HOST}/mp3/ZZT001_A1.mp3", "duration": 122},
                {"title": "B1 Closing", "url": f"https://{AUDIO_HOST}/mp3/ZZT001_B1.mp3", "duration": None},
            ]
            await shop.tracks.of("ZZT001", "visitor")
            assert len(fake.calls) == 1
            shop.tracks._known["ZZT001"] = (time.monotonic() - 1, [])
            await shop.tracks.of("ZZT001", "visitor")
            assert len(fake.calls) == 2

        run(scenario)

    def test_reference_with_a_slash_has_no_excerpt_and_is_not_a_failure(self, fake, run):
        async def scenario(shop):
            for _ in range(8):
                shop.tracks._known.clear()
                assert await shop.tracks.of("9/Z", "visitor") == []
            assert len(await shop.tracks.of("ZZT001", "visitor")) == 2

        run(scenario)

    def test_silent_shop_then_pause(self, fake, run):
        async def scenario(shop):
            fake.control({"error": 500})
            for n in range(9):
                with pytest.raises(ShopUnreachable):
                    await shop.tracks.of(f"ZZT{n}", "visitor")
            assert len(fake.calls) == 5
            fake.control({"error": None})
            _, items = await shop.live.check([1001], LISTED)
            assert items[0]["state"] == "buy", "silent audio does not stop the sales"

        run(scenario)

    @pytest.mark.parametrize("visitors", [1, 40])
    def test_slow_shop_and_long_queue_are_given_up(self, fake, run, monkeypatch, visitors):
        monkeypatch.setattr(tracks_module, "WAIT", 2)
        monkeypatch.setattr(tracks_module, "CALL", 0.2)

        async def scenario(shop):
            fake.control({"delay": 5})
            started = time.monotonic()
            answers = await asyncio.gather(
                *(shop.tracks.of(f"Q{n}", f"visitor {n % visitors}") for n in range(40)),
                return_exceptions=True,
            )
            assert all(isinstance(a, ShopUnreachable) for a in answers)
            assert time.monotonic() - started < 2
            # 2 at a time: the fifth failure opens the pause, nobody calls after it.
            assert 5 <= len(fake.calls) <= 6
            assert {str(a) for a in answers} >= {"too slow", "pause"}

        run(scenario)

    def test_crowd_on_a_healthy_shop_does_not_open_the_pause(self, fake, run, monkeypatch):
        monkeypatch.setattr(tracks_module, "WAIT", 0.3)

        async def scenario(shop):
            fake.control({"delay": 0.2})
            answers = await asyncio.gather(
                *(shop.tracks.of(f"Q{n}", f"visitor {n}") for n in range(40)), return_exceptions=True
            )
            served = sum(a == [] for a in answers)
            assert served == len(fake.calls) >= 2
            assert {str(a) for a in answers if a != []} == {"too many questions"}
            assert await shop.tracks.of("ZZT001", "visitor"), "no pause"
            assert len(shop.tracks._calls) == served + 1, "only real calls use the allowance"

        run(scenario)

    def test_longest_wait_of_a_visitor(self):
        assert tracks_module.WAIT + tracks_module.CALL <= 8

    def test_limits(self, fake, run, monkeypatch):
        monkeypatch.setattr(tracks_module, "MAX_REMEMBERED", 3)

        async def scenario(shop):
            fake.control({"delay": 0.02})
            answers = await asyncio.gather(
                *(shop.tracks.of(f"Q{n}", f"visitor {n}") for n in range(30)), return_exceptions=True
            )
            assert sum(isinstance(a, ShopUnreachable) for a in answers) == 20
            assert len(fake.calls) == 10 and fake.most_busy <= 2
            assert len(shop.tracks._known) == 3

        run(scenario, tracks_per_minute=10)

    def test_questions_of_one_visitor_wait_behind_one_another(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 0.05})
            many = [asyncio.create_task(shop.tracks.of(f"Q{n}", "busy")) for n in range(20)]
            await asyncio.sleep(0)
            # Even for the record that the busy visitor asked for last.
            assert await shop.tracks.of("Q19", "other") == []
            asked = [c["path"].rsplit("/", 1)[1] for c in fake.calls]
            assert asked.index("Q19") <= 2, "next after the two calls under way"
            assert await asyncio.gather(*many) == [[]] * 20, "and nobody is refused"
            assert len(fake.calls) == 20 and fake.most_busy <= 2

        run(scenario)

    def test_every_call_for_a_busy_visitor_is_answered_in_time(self, fake, run, monkeypatch):
        """Who waits too long is refused before the shop is asked, not after."""
        monkeypatch.setattr(tracks_module, "WAIT", 0.5)
        monkeypatch.setattr(tracks_module, "CALL", 1.5)

        async def scenario(shop):
            fake.control({"delay": 0.1})
            answers = await asyncio.gather(
                *(shop.tracks.of(f"Q{n}", "busy") for n in range(60)), return_exceptions=True
            )
            assert sum(a == [] for a in answers) == len(fake.calls) >= 2
            assert {str(a) for a in answers if a != []} == {"too many questions"}

        run(scenario)

    def test_share_of_one_visitor(self, fake, run):
        async def scenario(shop):
            answers = await asyncio.gather(
                *(shop.tracks.of(f"Q{n}", "busy") for n in range(30)), return_exceptions=True
            )
            assert sum(a == [] for a in answers) == len(fake.calls) == 5
            assert {str(a) for a in answers if a != []} == {"too many questions"}
            assert await shop.tracks.of("ZZT001", "other")
            assert await shop.tracks.of("ZZT001", "busy"), "a known answer costs nothing"

        run(scenario, tracks_per_visitor=5)

    def test_default_share_leaves_room_for_the_others(self):
        chosen = ShopSettings()
        assert chosen.tracks_per_minute >= 4 * chosen.tracks_per_visitor

    def test_visitor_who_leaves_holds_no_place(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 0.05})
            many = [asyncio.create_task(shop.tracks.of(f"Q{n}", "busy")) for n in range(20)]
            await asyncio.sleep(0.01)
            for question in many:
                question.cancel()
            await asyncio.gather(*many, return_exceptions=True)
            assert await shop.tracks.of("ZZT001", "busy")
            assert len(fake.calls) == 3, "the two calls under way, then this one"
            assert shop.tracks._waiting == []

        run(scenario)

    def test_each_record_costs_one_call_an_hour(self, run, monkeypatch):
        """Even when one visitor goes twice through more records than the shop has today."""
        asked = []

        async def answer(sku):
            asked.append(sku)
            return [], 3600

        async def scenario(shop):
            monkeypatch.setattr(shop.tracks, "_ask", answer)
            for n in [*range(2500), *range(2500)]:
                await shop.tracks.of(f"Q{n}", "busy")

        run(scenario, tracks_per_minute=6000, tracks_per_visitor=6000)
        assert len(asked) == 2500

    def test_answers_out_of_date_leave_the_memory(self, fake, run):
        async def scenario(shop):
            await shop.tracks.of("ZZT001", "visitor")
            shop.tracks._known["ZZT001"] = (time.monotonic() - 1, [])
            await shop.tracks.of("ZZT003", "visitor")
            assert list(shop.tracks._known) == ["ZZT003"]

        run(scenario)
