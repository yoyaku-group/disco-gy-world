"""Live check and audio excerpts: the shop must never be called more than agreed."""

import asyncio
import gzip
import json
import time
from collections import Counter

import pytest

from packages.api.shop import ahead as ahead_module
from packages.api.shop import live as live_module
from packages.api.shop import tracks as tracks_module
from packages.api.shop.config import ShopSettings
from packages.api.shop.service import Shop
from packages.api.shop.tracks import _audio_url, _seconds, clip_path, read_passes, read_tracks
from packages.api.shop.upstream import AHEAD, BUYING, LISTENING, READING, Pace, ShopUnreachable, TooMany
from packages.api.tests.fake_shop import (
    AUDIO_HOST, PASS, RELAY, SUPPLIER, RunningShop, kept_by_a_supplier,
)

LISTED = {i: {} for i in range(1, 2000)}
# The shop has a list of tracks, and its files are where we do not send visitors.
ELSEWHERE = '{"tracks": [{"title": "A1", "preview_url": "https://elsewhere.invalid/a.mp3"}]}'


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
            "live_gap": 0.01, "calls_per_second": 1000, "audio_hosts": frozenset([AUDIO_HOST]),
            **changes,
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
        assert (chosen.tracks_memory, chosen.silence_memory) == (86400, 10800)
        assert chosen.calls_per_second == 4, "the shop takes about five a second from one address"
        assert 1 / chosen.live_gap <= chosen.calls_per_second / 2, "half of them are left for the rest"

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

    def test_a_sender_stopped_before_it_starts_frees_its_place(self, fake, run):
        async def scenario(shop):
            for i in range(1001, 1004):
                asked = asyncio.create_task(shop.live.check([i], LISTED))
                await asyncio.sleep(0)
                await shop.live.close()
                asked.cancel()
            assert not shop.live._senders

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


async def leave(pace, *orders) -> list:
    """Ask for all these turns at once: [(order, seconds after the start)], as they leave."""
    left, started = [], time.monotonic()

    async def one(order):
        await pace.turn(order)
        left.append((order, time.monotonic() - started))

    await asyncio.gather(*(one(order) for order in orders))
    return left


class TestPace:
    def test_a_group_at_once_then_one_at_a_time(self):
        left = asyncio.run(leave(Pace(20), *[LISTENING] * 10))
        at = [when for _, when in left]
        assert at[3] < 0.05, "four after a quiet moment"
        assert all(when >= 0.05 * (n - 3) - 0.002 for n, when in enumerate(at)), at

    def test_who_buys_leaves_first_then_in_the_order_of_arrival(self):
        async def scenario():
            pace = Pace(50)
            await leave(pace, *[LISTENING] * 4)
            return await leave(pace, AHEAD, LISTENING, READING, BUYING, LISTENING, BUYING)

        assert [order for order, _ in asyncio.run(scenario())] == [
            BUYING, BUYING, READING, LISTENING, LISTENING, AHEAD]

    def test_a_question_given_up_holds_nobody_back(self):
        async def scenario():
            pace = Pace(10)
            await leave(pace, *[LISTENING] * 4)
            gone = [asyncio.create_task(pace.turn(BUYING)) for _ in range(20)]
            await asyncio.sleep(0)
            for question in gone:
                question.cancel()
            [(_, when)] = await leave(pace, AHEAD)
            assert when < 0.3, "one turn, not twenty-one"
            assert not pace._line

        asyncio.run(scenario())

    def test_too_many_says_the_shop_so_everything_waits_a_moment(self, fake, run):
        async def scenario(shop):
            fake.control({"error": 429})
            with pytest.raises(TooMany):
                await shop.tracks.of("ZZT001", "visitor")
            fake.control({"error": None})
            assert await shop.tracks.of("ZZT001", "visitor")
            first, second = [c["at"] for c in fake.calls]
            assert second - first >= 0.95

        run(scenario)

    def test_a_live_check_the_shop_refuses_leaves_again_by_itself(self, fake, run):
        async def scenario(shop):
            fake.control({"error": 429})
            asked = asyncio.create_task(shop.live.check([1001, 1012], LISTED))
            await until(lambda: fake.calls)
            fake.control({"error": None})
            _, items = await asked
            assert [i["state"] for i in items] == ["buy", "buy"], "the visitor saw nothing of it"
            assert len(fake.calls) == 2 and not shop.live._waiting

        run(scenario)

    def test_one_question_refused_for_long_stops_no_sale(self, fake, run, monkeypatch):
        """However often it leaves, it counts once: the next question finds no pause."""
        monkeypatch.setattr("packages.api.shop.upstream._asked_to_wait", lambda _: 0.01)

        async def scenario(shop):
            fake.control({"error": 429})
            assert await refused(shop, 1001)
            await until(lambda: not shop.live._senders)
            assert len(fake.calls) > 5 and not shop.live._waiting and not shop.live._breaker.is_open
            fake.control({"error": None})
            assert not await refused(shop, 1012)

        run(scenario, live_timeout=0.3)

    def test_a_shop_that_always_refuses_gets_a_pause_like_one_that_is_down(self, fake, run, monkeypatch):
        monkeypatch.setattr("packages.api.shop.upstream._asked_to_wait", lambda _: 0.01)

        async def scenario(shop):
            fake.control({"error": 429})
            for i in range(1001, 1006):
                assert await refused(shop, i)
                await until(lambda: not shop.live._senders)
            asked = len(fake.calls)
            assert await refused(shop, 1012)
            assert len(fake.calls) == asked and not shop.live._waiting

        run(scenario, live_timeout=0.1)

    def test_time_spent_at_the_door_counts_in_the_gap_of_live_checks(self, fake, run):
        async def scenario(shop):
            await asyncio.gather(*(shop._http.turn(LISTENING) for _ in range(4)))
            for i in (1001, 1012):
                await shop.live.check([i], LISTED)
            first, second = [c["at"] for c in fake.calls]
            assert second - first >= 0.49

        run(scenario, calls_per_second=4, live_gap=0.5)

    def test_a_crowd_that_listens_holds_back_nobody_who_buys(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            listening = [
                asyncio.create_task(shop.tracks.of(f"Q{n}", f"visitor {n}")) for n in range(60)
            ]
            await asyncio.sleep(0.5)
            for i in range(1012, 1017):
                started = time.monotonic()
                _, items = await shop.live.check([i], LISTED)
                assert items[0]["state"] == "buy"
                assert time.monotonic() - started < 0.6
            assert sum(not t.done() for t in listening) > 20, "and the crowd is still waiting"
            at = [c["at"] for c in fake.calls]
            for n, when in enumerate(at[4:], 4):
                assert when - at[0] >= (n - 3) / 20 - 0.1, "everything together keeps the pace"
            for question in listening:
                question.cancel()
            await asyncio.gather(*listening, return_exceptions=True)

        run(scenario, calls_per_second=20)

    def test_a_shop_that_never_answers_costs_a_second_then_pauses(self, fake, run):
        async def scenario(shop):
            fake.control({"delay": 30})
            calls_at_pause = None
            for i in range(1001, 1011):
                started = time.monotonic()
                assert await refused(shop, i)
                assert time.monotonic() - started < 1
                if shop.live._breaker.is_open and calls_at_pause is None:
                    calls_at_pause = len(fake.calls)
            assert calls_at_pause is not None, "the pause opens"
            assert shop.live._breaker._failures == 5 and shop.live._breaker.is_open
            assert len(fake.calls) == calls_at_pause, "no call goes out during the pause"
            assert shop.live._waiting == [] and shop._http._pace._line == []
            fake.control({"delay": 0})
            await asyncio.sleep(0.6)
            _, items = await shop.live.check([1011], LISTED)
            assert items[0]["state"] == "buy"
            assert shop.live._waiting == [] and shop._http._pace._line == []

        run(scenario, live_timeout=0.3, breaker_pause=0.5)


class TestExcerptsOfASupplier:
    HEARD = f"https://{RELAY}/track/ZZT001/0?token={PASS}"
    TAKEN = {"audio_suppliers": frozenset([SUPPLIER]), "audio_relay": RELAY}

    @pytest.mark.parametrize("change", [
        {"audio_kind": "f"}, {"audio_kind": None}, {"token": None}, {"token": "short"},
        {"token": PASS + "&x=1"}, {"token": PASS + " "}, {"stream_url": None},
        {"stream_url": f"http://{RELAY}/track/1"}, {"stream_url": "https://elsewhere.invalid/1"},
        {"stream_url": f"https://{RELAY}/track/1?x=1"}, {"preview_url": None},
        {"preview_url": "https://elsewhere.invalid/a.mp3"},
    ])
    def test_no_pass(self, change):
        row = json.loads(kept_by_a_supplier("ZZT001"))["tracks"][0]
        named = frozenset([SUPPLIER])
        assert list(read_passes({"tracks": [row]}, named, RELAY)) == [0]
        assert read_passes({"tracks": [{**row, **change}]}, named, RELAY) == {}
        assert read_passes({"tracks": [row]}, frozenset(), RELAY) == {}, "no supplier is named"

    @pytest.mark.parametrize("data", [{}, {"tracks": None}, {"tracks": ["x", None, {}]}])
    def test_nonsense_holds_no_pass(self, data):
        assert read_passes(data, frozenset([SUPPLIER]), RELAY) == {}

    def test_a_pass_serves_for_a_while_then_another_is_asked(self, fake, run, monkeypatch):
        monkeypatch.setattr(tracks_module, "PASS_KEPT", 0.3)

        async def scenario(shop):
            fake.control({"raw": {"audio": kept_by_a_supplier("ZZT001")}})
            for _ in range(3):
                assert await shop.tracks.clip("ZZT001", 0, "visitor") == self.HEARD
            assert len(fake.calls) == 1, "the pass came with the list"
            await asyncio.sleep(0.4)
            assert await shop.tracks.clip("ZZT001", 0, "visitor") == self.HEARD
            assert len(fake.calls) == 1, "it lasts an hour"

            ends_soon = kept_by_a_supplier("ZZT002", lasts=tracks_module.PASS_LEFT)
            fake.control({"raw": {"audio": ends_soon}})
            for _ in range(3):
                assert await shop.tracks.clip("ZZT002", 0, "visitor")
            assert len(fake.calls) == 2
            await asyncio.sleep(0.4)
            assert await shop.tracks.clip("ZZT002", 0, "visitor")
            assert len(fake.calls) == 3

        run(scenario, **self.TAKEN)

    def test_an_address_that_nobody_was_given_asks_nothing(self, fake, run):
        async def scenario(shop):
            fake.control({"raw": {"audio": kept_by_a_supplier("ZZT001")}})
            await shop.tracks.of("ZZT001", "visitor")
            for index in (1, 2, 50):
                assert await shop.tracks.clip("ZZT001", index, "visitor") is None
            assert len(fake.calls) == 1

        run(scenario, **self.TAKEN)

    @pytest.mark.parametrize("ends", [None, "soon", 1], ids=["not said", "a word", "long ago"])
    def test_a_pass_that_may_be_over_is_not_given(self, fake, run, ends):
        async def scenario(shop):
            answer = json.loads(kept_by_a_supplier("ZZT001"))
            fake.control({"raw": {"audio": json.dumps({**answer, "expires_at": ends})}})
            assert [t["title"] for t in await shop.tracks.of("ZZT001", "visitor")] == ["B Side"]

        run(scenario, **self.TAKEN)

    def test_after_a_restart_the_list_is_known_and_the_pass_is_not(self, fake, run, tmp_path):
        async def before(shop):
            fake.control({"raw": {"audio": kept_by_a_supplier("ZZT001")}})
            await shop.tracks.of("ZZT001", "visitor")

        async def after(shop):
            shop.tracks.load()
            assert len(await shop.tracks.of("ZZT001", "visitor")) == 2
            assert len(fake.calls) == 1
            assert await shop.tracks.clip("ZZT001", 0, "visitor") == self.HEARD
            assert len(fake.calls) == 2

        run(before, **self.TAKEN)
        written = (tmp_path / "shop_tracks.json").read_text()
        assert clip_path("ZZT001", 0) in written and PASS not in written
        run(after, **self.TAKEN)

    def test_once_a_supplier_is_named_its_records_are_asked_about_again(self, fake, run):
        async def titles(shop):
            shop.tracks.load()
            return [t["title"] for t in await shop.tracks.of("ZZT001", "visitor")]

        only = json.loads(kept_by_a_supplier("ZZT001"))
        only["tracks"] = only["tracks"][:1]
        fake.control({"raw": {"audio": json.dumps(only)}})
        assert [run(titles), run(titles)] == [[], []] and len(fake.calls) == 1
        assert run(titles, **self.TAKEN) == ["A Side"] and len(fake.calls) == 2
        assert run(titles) == [], "and no more once it is not named"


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

    def test_no_excerpt_is_asked_again_sooner_than_an_excerpt(self, fake, run):
        async def scenario(shop):
            fake.control({"raw": {"audio/tracks/ZZT003": ELSEWHERE}})
            for sku in ("9/Z", "ZZT003", "ZZT001"):
                await shop.tracks.of(sku, "visitor")
            left = {k: v[0] - time.monotonic() for k, v in shop.tracks._known.items()}
            assert 86300 < left["ZZT001"] <= 86400
            assert 10700 < left["9/Z"] <= 10800 and 10700 < left["ZZT003"] <= 10800

        run(scenario)

    def test_route_that_is_away_says_nothing_about_a_record(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            fake.control({"error": 404})
            with pytest.raises(ShopUnreachable):
                await shop.tracks.of("ZZT001", "visitor")
            assert shown(shop, "ZZT001")["has_audio"]
            fake.control({"error": None})
            assert len(await shop.tracks.of("ZZT001", "visitor")) == 2

        run(scenario)

    def test_only_safe_tracks_then_remembered(self, fake, run):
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

    def test_the_site_that_asks_ahead_is_not_one_visitor(self, fake, run):
        async def scenario(shop):
            for n in range(5):
                await shop.tracks.ahead(f"Q{n}")
            assert len(fake.calls) == 5

        run(scenario, tracks_per_visitor=2)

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

    def test_each_record_costs_one_call(self, run, monkeypatch):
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


class TestSecondDay:
    """All the answers of a first day grow old together: a crowd must not wait then."""

    DAY = 86400

    @pytest.mark.parametrize("age, ahead, calls", [
        (1.5 * DAY, 3, 0), (2.1 * DAY, 3, 1), (1.5 * DAY, 0, 1), (0.5 * DAY, 0, 0),
    ], ids=["the site asks again", "too old", "nobody asks again", "still its day"])
    def test_an_answer_that_has_had_its_day(self, fake, run, age, ahead, calls):
        async def scenario(shop):
            old = [{"title": "A1", "url": f"https://{AUDIO_HOST}/old.mp3", "duration": None}]
            shop.tracks._known["ZZT001"] = (time.monotonic() + self.DAY - age, old)
            assert (await shop.tracks.of("ZZT001", "visitor") == old) == (not calls)
            assert len(fake.calls) == calls

        run(scenario, tracks_ahead=ahead)

    def test_no_excerpt_is_never_an_old_answer(self, fake, run):
        async def scenario(shop):
            shop.tracks._known["ZZT001"] = (time.monotonic() - 1, [])
            assert await shop.tracks.of("ZZT001", "visitor"), "the shop may have added the file"

        run(scenario)

    def test_kept_across_a_restart(self, fake, run):
        async def ask(shop):
            tracks = await shop.tracks.of("ZZT001", "visitor")
            shop.tracks._known["ZZT001"] = (time.monotonic() - 60, tracks)

        async def restarted(shop):
            shop.tracks.load()
            assert not shop.tracks.remembers("ZZT001") and await shop.tracks.of("ZZT001", "visitor")

        run(ask)
        run(restarted)
        assert len(fake.calls) == 1


class TestTracksOnDisk:
    """A restart does not ask again what was known."""

    def test_known_after_a_restart(self, fake, run):
        async def ask(shop):
            await shop.catalogue.refresh()
            return [await shop.tracks.of(sku, "visitor") for sku in ("ZZT001", "9/Z")]

        async def restarted(shop):
            shop.catalogue.load()
            shop.tracks.load()
            answers = [await shop.tracks.of(sku, "visitor") for sku in ("ZZT001", "9/Z")]
            left = {sku: until - time.monotonic() for sku, (until, _) in shop.tracks._known.items()}
            assert 86000 < left["ZZT001"] <= 86400 and 10000 < left["9/Z"] <= 10800
            assert not shown(shop, "9/Z")["has_audio"], "learned after the last reading"
            return answers

        before, calls = run(ask), len(fake.calls)
        assert run(restarted) == before and before[0] and len(fake.calls) == calls

    @pytest.mark.parametrize("change", [
        {"audio_hosts": frozenset(["another.invalid"])}, {"tracks_memory": 0},
    ], ids=["host no longer allowed", "nothing remembered"])
    def test_old_answers_that_the_settings_no_longer_allow(self, run, change):
        async def ask(shop):
            await shop.tracks.of("ZZT001", "visitor")

        async def restarted(shop):
            shop.tracks.load()
            assert not shop.tracks.remembers("ZZT001")

        run(ask)
        run(restarted, **change)

    @pytest.mark.parametrize("text", [
        "", "{", "[]", '{"shop": "https://elsewhere.invalid", "known": {}}',
        '{"shop": "SHOP", "known": {"ZZT001": [1e12, [{"title": "A1"}]]}}',
        '{"shop": "SHOP", "known": {"ZZT001": 3}}',
    ])
    def test_damaged_file_counts_as_no_file(self, server, fake, run, tmp_path, caplog, text):
        (tmp_path / "shop_tracks.json").write_text(text.replace("SHOP", server.url))

        async def scenario(shop):
            shop.tracks.load()
            assert len(await shop.tracks.of("ZZT001", "visitor")) == 2

        run(scenario)
        assert caplog.text.count("shop audio: file ignored") == 1

    def test_an_entry_that_says_nonsense_is_left_out(self, server, fake, run, tmp_path, monkeypatch):
        """And never more records than the memory holds, never more excerpts than a record may have."""
        good = {"title": "A1", "url": f"https://{AUDIO_HOST}/a.mp3", "duration": 60}
        nonsense = [
            {**good, "title": 7}, {**good, "title": ""}, {**good, "title": "\ud800"}, {**good, "more": 1},
            {**good, "duration": "2:02"}, {**good, "duration": -5}, {"title": "A1", "url": good["url"]},
        ]
        kept = [[good] * 50, *([good, bad] for bad in nonsense), [good] * 50, [{**good, "duration": None}]]
        known = {f"Q{n}": [time.time() + 1000, tracks] for n, tracks in enumerate(kept)}
        monkeypatch.setattr(tracks_module, "MAX_REMEMBERED", len(kept) - 1)
        (tmp_path / "shop_tracks.json").write_text(json.dumps({"shop": server.url, "known": known}))

        async def scenario(shop):
            shop.tracks.load()
            assert {sku: len(tracks) for sku, (_, tracks) in shop.tracks._known.items()} == {"Q8": 20, "Q9": 1}

        run(scenario)

    def test_the_newest_is_on_the_disk_at_the_end(self, fake, run, monkeypatch, tmp_path):
        """A writing that a slow disk holds up must not undo the one that came after it."""
        monkeypatch.setattr(tracks_module, "WRITE_EVERY", 0)
        write, slow = tracks_module.replace_json, [0.3]

        def replace_json(path, data):
            time.sleep(slow.pop() if slow else 0)
            write(path, data)
        monkeypatch.setattr(tracks_module, "replace_json", replace_json)

        async def scenario(shop):
            await shop.tracks.of("ZZT001", "visitor")
            first = asyncio.create_task(shop.tracks.keep())
            await until(lambda: not slow)
            await shop.tracks.of("ZZT003", "visitor")
            await shop.tracks.close()
            await first
            on_disk = json.loads((tmp_path / "shop_tracks.json").read_text())["known"]
            assert set(on_disk) == {"ZZT001", "ZZT003"}

        run(scenario)

    def test_full_disk_stops_nobody(self, fake, run, monkeypatch, caplog):
        def full(*_):
            raise OSError(28, "No space left on device")
        monkeypatch.setattr(tracks_module, "replace_json", full)
        monkeypatch.setattr(tracks_module, "WRITE_EVERY", 0)

        async def scenario(shop):
            for sku in ("ZZT001", "ZZT003"):
                assert await shop.tracks.of(sku, "visitor")
                await shop.tracks.keep()
            assert shop.tracks._news, "written later, when there is room"

        run(scenario)
        assert caplog.text.count("shop audio: file not written") == 1


def shown(shop, sku: str) -> dict:
    """The record as visitors get it."""
    return shop.show([shop.catalogue.current.find(sku)])[0]


class TestHasAudio:
    @pytest.mark.parametrize("sku", ["ZZT001", "9/Z"], ids=["files elsewhere", "refused reference"])
    def test_record_without_a_playable_excerpt_says_so_until_one_comes(self, fake, run, sku):
        async def scenario(shop):
            await shop.catalogue.refresh()
            assert shown(shop, sku)["has_audio"], "what the shop says, as long as nobody asked"
            fake.control({"raw": {"audio/tracks/ZZT001": ELSEWHERE}})
            assert await shop.tracks.of(sku, "visitor") == []
            assert not shown(shop, sku)["has_audio"] and shown(shop, "ZZT003")["has_audio"]
            await shop.catalogue.refresh()
            assert not shown(shop, sku)["has_audio"], "a new reading does not know better"

            shop.tracks._known.clear()  # some hours later: the shop has the file, or takes the reference
            fake.control({"raw": {"audio/tracks/": f'{{"tracks": [{{"preview_url": "https://{AUDIO_HOST}/a.mp3"}}]}}'}})
            assert await shop.tracks.of(sku, "visitor")
            assert shown(shop, sku)["has_audio"]

        run(scenario)

    def test_failure_does_not_change_it(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            fake.control({"error": 500})
            with pytest.raises(ShopUnreachable):
                await shop.tracks.of("ZZT001", "visitor")
            assert shown(shop, "ZZT001")["has_audio"]

        run(scenario)

    def test_silence_that_nobody_checks_again_is_forgotten(self, fake, run):
        """Without the questions of the site itself, no visitor would ask: the page sees no excerpt."""
        async def scenario(shop):
            await shop.catalogue.refresh()
            await shop.tracks.of("9/Z", "visitor")
            shop.catalogue.silent["9/Z"] -= 1.9 * shop.settings.silence_memory
            await shop.catalogue.refresh()
            assert not shown(shop, "9/Z")["has_audio"]
            shop.catalogue.silent["9/Z"] -= 0.2 * shop.settings.silence_memory
            await shop.catalogue.refresh()
            assert shown(shop, "9/Z")["has_audio"]

        run(scenario)


class TestAhead:
    """The questions that the site asks by itself after a reading."""

    @pytest.fixture(autouse=True)
    def quick(self, monkeypatch):
        monkeypatch.setattr(ahead_module, "GAP", 0.01)
        monkeypatch.setenv("SHOP_MODE", "on")
        monkeypatch.delenv("SHOP_MODE_FILE", raising=False)

    @pytest.fixture
    def rounds(self, run):
        """Run a scenario next to a shop that is started, once its first round is over."""
        def run_started(scenario, **changes):
            async def started(shop):
                shop.start()
                await over(shop)
                return await scenario(shop)
            return run(started, **changes)
        return run_started

    def test_goes_down_each_genre_until_enough_can_be_heard(self, fake, rounds):
        silent = {"ZZT001", "ZZT012", "ZZT013", "ZZT014", "9/Z"}
        fake.control({"raw": {f"audio/tracks/{sku}": ELSEWHERE for sku in silent}})

        async def scenario(shop):
            asked = questions(fake)
            needed = set()
            newest = shop.catalogue.current.page(None, None, "new", 40, None, "buy")[1]
            for enough, records in [(3, newest), *((2, l) for l in shop.catalogue.current.by_genre.values())]:
                for record in records:
                    # What the shop itself gives as silent is not asked.
                    if enough and record["has_audio"]:
                        needed.add(record["sku"])
                        enough -= record["sku"] not in silent
            assert set(asked[:len(needed)]) == needed, "first those that visitors meet first"
            assert len(silent & needed) > 2 and len(needed) < 30
            with_sound = [r["sku"] for r in shop.catalogue.current.records if r["has_audio"]]
            assert sorted(asked) == sorted(with_sound), "then all the others, and each one once"

            for records in shop.catalogue.current.by_genre.values():
                first = next((r for r in shop.show(records) if r["has_audio"]), None)
                if first:
                    assert shop.tracks.remembers(first["sku"]), "the first sound waits for nobody"
            before = len(asked)
            assert await shop.tracks.of(first["sku"], "visitor") and len(questions(fake)) == before

        rounds(scenario, tracks_ahead=2)

    @pytest.fixture(autouse=True)
    def few_newest(self, monkeypatch):
        monkeypatch.setattr(ahead_module, "NEWEST", 3)

    def test_every_genre_gets_one_before_any_gets_two(self, fake, rounds):
        async def scenario(shop):
            fronts = {
                next(r["sku"] for r in records if r["has_audio"])
                for records in shop.catalogue.current.by_genre.values()
                if any(r["has_audio"] for r in records)
            }
            asked = questions(fake)
            assert set(asked[:len(fronts)]) == fronts and len(asked) > len(fronts)

        rounds(scenario)

    def test_one_at_a_time_and_a_gap_apart(self, fake, rounds, monkeypatch):
        monkeypatch.setattr(ahead_module, "GAP", 0.05)

        async def scenario(shop):
            at = [c["at"] for c in fake.calls_to("audio")]
            assert len(at) > 10
            assert min(after - before for before, after in zip(at, at[1:])) >= 0.045
            assert fake.most_busy == 1

        rounds(scenario)

    def test_nothing_more_until_an_answer_is_forgotten(self, fake, rounds):
        async def scenario(shop):
            first = len(questions(fake))
            for _ in range(3):
                await again(shop)
            assert len(questions(fake)) == first
            shop.tracks._known.clear()
            await again(shop)
            assert 0 < len(questions(fake)) - first <= first
            assert "9/Z" not in questions(fake)[first:], "silence is believed longer"

        rounds(scenario)

    def test_an_answer_that_has_had_its_day_is_asked_again(self, fake, rounds):
        async def scenario(shop):
            until, tracks = shop.tracks._known["ZZT001"]
            shop.tracks._known["ZZT001"] = (until - shop.settings.tracks_memory, tracks)
            before = len(questions(fake))
            await again(shop)
            assert questions(fake)[before:] == ["ZZT001"] and shop.tracks.remembers("ZZT001")

        rounds(scenario)

    def test_silent_record_is_asked_again_some_hours_later(self, fake, rounds):
        """Wherever it stands: once it is known as silent, no visitor asks any more."""
        async def scenario(shop):
            last = [r["sku"] for r in shop.catalogue.current.page(None, None, "new", 40, None, "buy")[1]
                    if r["has_audio"]][-1]
            fake.control({"raw": {f"audio/tracks/{last}": ELSEWHERE}})
            shop.tracks._known.clear()
            await shop.tracks.of(last, "visitor")
            before = questions(fake).count(last)
            assert not shown(shop, last)["has_audio"]
            fake.control({"raw": {}})
            await again(shop)
            assert not shown(shop, last)["has_audio"], "not asked yet"
            shop.catalogue.silent[last] -= shop.settings.silence_memory
            await again(shop)
            assert questions(fake).count(last) == before + 1 and shown(shop, last)["has_audio"]

        rounds(scenario, tracks_ahead=1)

    def test_stops_after_a_few_failures_and_refuses_no_visitor(self, fake, rounds, caplog):
        fake.control({"raw": {"audio": '{"code": "internal_server_error"}'}})

        async def scenario(shop):
            assert len(questions(fake)) == 5
            assert not shop.tracks.paused and shown(shop, "ZZT001")["has_audio"]
            await asyncio.sleep(0.2)
            assert len(questions(fake)) == 5, "nothing before the next reading"
            await again(shop)
            assert len(questions(fake)) == 10
            assert caplog.text.count("not asked ahead") == 1, "said once per outage"
            fake.control({"raw": {}})
            assert await shop.tracks.of("ZZT001", "visitor")
            await again(shop)
            assert len(questions(fake)) > 20

        rounds(scenario)

    def test_a_few_records_that_always_fail_do_not_stop_the_others(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            with_sound = [r["sku"] for r in shop.catalogue.current.records if r["has_audio"]]
            failing = with_sound[:12]
            fake.control({"raw": {f"audio/tracks/{sku}": "{" for sku in failing}})
            shop.start()
            await over(shop)
            for _ in range(4):
                await again(shop)
            asked = Counter(questions(fake))
            assert set(asked) == set(with_sound), "nobody waits behind them for ever"
            assert max(asked.values()) == 1, "and they are left alone for some hours"

        run(scenario)

    def test_one_failure_does_not_hold_back_the_others(self, fake, rounds):
        async def scenario(shop):
            asked = questions(fake)
            assert asked.count("ZZT001") == 1 and len(asked) > 10

        fake.control({"raw": {"audio/tracks/ZZT001": "{"}})
        rounds(scenario)

    def test_nothing_during_a_pause(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            fake.control({"raw": {"audio": "{"}})
            for n in range(5):
                with pytest.raises(ShopUnreachable):
                    await shop.tracks.of(f"Q{n}", "visitor")
            fake.control({"raw": {}})
            shop.start()
            await over(shop)
            assert shop.tracks.paused and len(questions(fake)) == 5

        run(scenario)

    @pytest.mark.parametrize("off", ["shop", "world"])
    def test_nothing_when_the_shop_is_off(self, fake, rounds, monkeypatch, off):
        if off == "world":
            monkeypatch.setenv("SHOP_MODE", "off")
        else:
            fake.control({"mode": "off"})

        async def scenario(shop):
            assert len(shop.catalogue.current) == 40 and questions(fake) == []

        rounds(scenario)

    def test_nothing_when_it_is_not_wanted(self, fake, run):
        async def scenario(shop):
            shop.start()
            await over(shop)
            assert questions(fake) == []

        run(scenario, tracks_ahead=0)

    def test_visitors_go_first_and_wait_no_longer(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            fake.control({"delay": 1})
            shop.start()
            await until(lambda: shop.tracks.busy)
            await asyncio.sleep(0.5)
            started = time.monotonic()
            visitors = asyncio.gather(*(shop.tracks.of(f"Q{n}", f"visitor {n}") for n in range(2)))
            await asyncio.sleep(0.8)
            # The site has had its answer, the visitors still wait for theirs.
            assert [who for _, who in shop.tracks._calls] == [None, "visitor 0", "visitor 1"]
            await visitors
            assert time.monotonic() - started < 1.8, "both at once, next to the question of the site"

        run(scenario)

    def test_visitor_shares_the_question_under_way(self, fake, run):
        async def scenario(shop):
            await shop.catalogue.refresh()
            fake.control({"delay": 0.5})
            shop.start()
            await until(lambda: shop.tracks._calls)
            [sku] = shop.tracks._running
            assert await shop.tracks.of(sku, "visitor")
            assert [who for _, who in shop.tracks._calls] == [None]

        run(scenario)

    def test_a_new_reading_in_the_middle_of_a_round_ends_it(self, fake, run):
        async def scenario(shop):
            base = fake.records[1001]
            fake.control({"delay": 0.05})
            await shop.catalogue.refresh()
            shop.start()
            await until(lambda: len(questions(fake)) >= 3)
            fake.records[3001] = {**base, "id": 3001, "sku": "NEW001", "title": "New Record"}
            before = len(questions(fake))
            assert await shop.catalogue.refresh()
            assert shop.catalogue.current.find("NEW001")
            await over(shop)
            asked = questions(fake)
            after = asked[before:]
            assert "NEW001" in after, "the records of the new list are asked"
            assert after.index("NEW001") < 2, "the round of the old list ended, the new one starts at once"
            assert max(Counter(asked).values()) == 1, "no record is asked twice"

        run(scenario)


def questions(fake) -> list:
    """The references asked to the audio route, in order."""
    return [c["path"].split("/tracks/")[1] for c in fake.calls_to("audio")]


async def until(condition) -> None:
    """Wait for an event, not for a time: a busy machine can be slow."""
    async with asyncio.timeout(90):
        while not condition():
            await asyncio.sleep(0.005)


async def over(shop) -> None:
    """Wait for the end of a round on the last catalogue: nothing is asked for a while."""
    await until(lambda: len(shop.catalogue.current))
    calls, quiet = 0, 0
    while quiet < 15:
        await asyncio.sleep(0.02)
        now = len(shop.tracks._calls)
        quiet = 0 if shop.tracks.busy or now != calls else quiet + 1
        calls = now


async def again(shop) -> None:
    """One more reading, and the round that follows it."""
    await shop.catalogue.refresh()
    await over(shop)
