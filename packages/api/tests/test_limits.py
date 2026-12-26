"""Limits per visitor, work at the same time, and the shares of the Discogs allowance."""

import threading
import time

import pytest
from anyio import to_thread
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from fastapi import HTTPException
from fastapi.testclient import TestClient
from packages.api import discogs_client, limits


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(limits, "_now", lambda: now[0])
    return now


def refused(answer):
    return answer.status_code == 429 and int(answer.headers["retry-after"]) >= 1


def use_up(browser, path, limit):
    for _ in range(limits.LIMITS[limit].calls):
        assert browser.get(path).status_code == 200
    answer = browser.get(path)
    assert refused(answer), answer.status_code
    return answer


class TestPerVisitor:
    def test_the_lists_of_the_shop_are_counted_even_while_it_starts(self, new_browser, monkeypatch):
        monkeypatch.setitem(limits.LIMITS, "search", limits.Limit(3, 60))
        browser = new_browser()
        for _ in range(3):
            assert browser.get("/api/shop/in-stock?q=house").status_code == 503
        assert refused(browser.get("/api/shop/in-stock?q=house"))

    @pytest.mark.parametrize("path,limit", [
        ("/api/search/unified?q=house", "search"),
        ("/api/search?q=house", "search"),
        ("/api/labels/Svek/genres", "catalogue"),
        ("/api/artists/The Persuader/timeline", "catalogue"),
        ("/api/shops?lat=52.5&lng=13.4", "catalogue"),
        ("/api/labels/nobody/genres", "whole_table"),
        ("/api/artists/nobody/releases", "whole_table"),
        ("/api/releases", "whole_table"),
        ("/api/auth/discogs/login", "sign_in"),
    ])
    def test_it_ends_then_comes_back(self, discogs, new_browser, clock, monkeypatch, path, limit):
        monkeypatch.setitem(limits.LIMITS, limit, limits.Limit(3, limits.LIMITS[limit].seconds))
        answer = use_up(new_browser("203.0.113.1"), path, limit)
        assert new_browser("203.0.113.2").get(path).status_code == 200
        clock[0] += int(answer.headers["retry-after"])
        assert new_browser("203.0.113.1").get(path).status_code == 200

    def test_a_lively_visit_passes(self, discogs, new_browser, clock):
        """Two minutes of a quick visitor: every limited call the site makes for it."""
        browser = new_browser()
        for path in ("/api/auth/config", "/api/auth/me"):
            assert browser.get(path).status_code == 200
        browser.sign_in(discogs, "digger")
        for step in range(24):  # every five seconds
            clock[0] += 5
            for path in (
                "/api/search/unified?q=ho&limit=6", "/api/search/unified?q=house&limit=6",
                "/api/labels/Svek/genres", "/api/artists/The Persuader/timeline",
            ):
                answer = browser.get(path)
                assert answer.status_code == 200, (step, path, answer.text)

    # The numbers of the next one are visits, not limits: they stay as they are
    # when a limit changes.

    def test_ten_people_behind_one_address_search_three_times_each(self, new_browser, clock):
        browser = new_browser()
        for call in range(120):  # four calls while typing a word, in one minute
            word = "deep house"[: 2 + 2 * (call % 4)]
            assert browser.get(f"/api/search/unified?q={word}").status_code == 200, call
            clock[0] += 0.5

    def test_sixty_people_behind_one_address_at_their_busiest(self, new_browser, clock):
        """Ten calls each in one minute: the lists of a few places and a word or two."""
        browser = new_browser()
        for call in range(600):
            path = ("/api/search?q=house", "/api/search/unified?q=house")[call % 2]
            assert browser.get(path).status_code == 200, call
            clock[0] += 0.1

    def test_memory_is_bounded(self):
        window = limits.SlidingWindow(max_keys=100)
        for n in range(1000):
            window.take("search", f"visitor-{n}")
        assert len(window) == 100


class TestAtTheSameTime:
    def test_a_few_work_a_few_wait_the_others_leave(self):
        turns = limits.Turns(working=2, waiting=3, each=1, patience=30)
        inside, most, refused = [0], [0], []
        lock, door = threading.Lock(), threading.Event()

        def work(visitor):
            try:
                with turns.turn(visitor):
                    with lock:
                        inside[0] += 1
                        most[0] = max(most[0], inside[0])
                    door.wait(30)
                    with lock:
                        inside[0] -= 1
            except HTTPException as error:
                refused.append(error)

        threads = [threading.Thread(target=work, args=(f"visitor-{n}",)) for n in range(12)]
        for thread in threads:
            thread.start()
        deadline = time.monotonic() + 30
        while len(refused) < 7 and time.monotonic() < deadline:
            time.sleep(0.01)
        door.set()
        for thread in threads:
            thread.join(30)
        assert most[0] == 2
        assert [e.status_code for e in refused] == [503] * 7
        assert all(int(e.headers["Retry-After"]) >= 1 for e in refused)
        assert not turns._held
        with turns.turn("visitor-0"):  # every place is free again
            pass

    def test_waiting_ends(self):
        turns = limits.Turns(working=1, waiting=1, each=1, patience=0.01)
        with turns.turn("one"):
            with pytest.raises(HTTPException):
                with turns.turn("another"):
                    pass

    @pytest.mark.parametrize("name,path", [
        ("search", "/api/search/unified?q=house"),
        ("catalogue", "/api/labels/Svek/genres"),
        ("whole_table", "/api/labels/nobody/genres"),
    ])
    def test_one_visitor_leaves_places_for_the_others(self, new_browser, monkeypatch, name, path):
        turns = limits.Turns(working=3, waiting=0, each=2)
        monkeypatch.setitem(limits.TURNS, name, turns)
        with turns.turn("203.0.113.1"):
            assert new_browser("203.0.113.1").get(path).status_code == 200
            with turns.turn("203.0.113.1"):
                assert new_browser("203.0.113.1").get(path).status_code == 503
                assert new_browser("203.0.113.2").get(path).status_code == 200

    @pytest.mark.parametrize("name,path", [
        ("search", "/api/search/unified?q=house"),
        ("catalogue", "/api/labels/Svek/genres"),
    ])
    def test_five_who_take_all_they_may_leave_room_for_another(
        self, new_browser, monkeypatch, name, path
    ):
        """The first two are one person: a line often has an IPv4 and an IPv6 address."""
        five = ["203.0.113.1", "2001:db8::1", "203.0.113.2", "203.0.113.3", "203.0.113.4"]
        turns, answers, threads = limits.TURNS[name], [], []
        monkeypatch.setattr(turns, "_patience", 30)

        def ask(address):
            answers.append((address, new_browser(address).get(path).status_code))

        def send(addresses):
            """Come back when each of these calls has a place or its answer."""
            for address in addresses:
                threads.append(threading.Thread(target=ask, args=(address,)))
                threads[-1].start()
            deadline = time.monotonic() + 30
            while turns._held.total() + len(answers) < len(threads):
                assert time.monotonic() < deadline
                time.sleep(0.01)

        working = 0
        while turns._work.acquire(blocking=False):  # for now, nobody's turn comes
            working += 1
        send(five * 6)
        send(["198.51.100.1"])
        for _ in range(working):
            turns._work.release()
        for thread in threads:
            thread.join(30)
        assert ("198.51.100.1", 200) in answers
        assert {status for _, status in answers} == {200, 503}

    @pytest.mark.parametrize("name,path", [
        ("search", "/api/search/unified?q=house"),
        ("catalogue", "/api/labels/Svek/genres"),
    ])
    def test_four_people_behind_one_address_at_the_same_moment(
        self, new_browser, monkeypatch, name, path
    ):
        """Nobody is sent away: they wait for their turn."""
        turns, answers = limits.TURNS[name], []
        monkeypatch.setattr(turns, "_patience", 30)
        threads = [threading.Thread(
            target=lambda: answers.append(new_browser("203.0.113.1").get(path).status_code)
        ) for _ in range(4)]
        working = 0
        while turns._work.acquire(blocking=False):  # for now, nobody's turn comes
            working += 1
        for thread in threads:
            thread.start()
        deadline = time.monotonic() + 30
        while turns._held.total() + len(answers) < 4:
            assert time.monotonic() < deadline
            time.sleep(0.01)
        for _ in range(working):
            turns._work.release()
        for thread in threads:
            thread.join(30)
        assert answers == [200] * 4

    def test_all_together_leave_threads_for_the_rest(self):
        """Whoever has a place holds a thread. The routes that need no place have others."""
        from packages.api.main import app

        with TestClient(app) as online:
            threads = online.portal.call(to_thread.current_default_thread_limiter).total_tokens
        assert threads - sum(turns._places for turns in limits.TURNS.values()) >= 16
        assert all(turns._each * 2 <= turns._places for turns in limits.TURNS.values())

    def test_reading_the_whole_table_does_not_hold_the_others(self, client, monkeypatch):
        turns = limits.Turns(working=1, waiting=0, each=1)
        monkeypatch.setitem(limits.TURNS, "whole_table", turns)
        readers = ("/api/labels/nobody/genres", "/api/labels/nobody/releases",
                   "/api/artists/nobody/timeline", "/api/artists/nobody/releases",
                   "/api/releases?q=nobody", "/api/releases?label=Svek")
        with turns.turn("somebody"):
            for path in readers:
                answer = client.get(path)
                assert answer.status_code == 503, path
                assert int(answer.headers["retry-after"]) >= 1
            for path in ("/api/labels/Svek/genres", "/api/artists/The Persuader/timeline",
                         "/api/search/unified?q=house", "/api/health"):
                assert client.get(path).status_code == 200, path
        for path in readers:
            assert client.get(path).status_code == 200, path

    def test_searches_take_turns(self, client, monkeypatch):
        turns = limits.Turns(working=1, waiting=0, each=1)
        monkeypatch.setitem(limits.TURNS, "search", turns)
        with turns.turn("somebody"):
            assert client.get("/api/search/unified?q=house").status_code == 503
            assert client.get("/api/labels/Svek/genres").status_code == 200
        assert client.get("/api/search/unified?q=house").status_code == 200


class TestDiscogsAllowance:
    """Sign-ins cost calls to Discogs, which grants sixty a minute to the whole site."""

    LOGIN = "/api/auth/discogs/login"

    @pytest.fixture(autouse=True)
    def many_sign_ins(self, monkeypatch):
        """Out of the way, so that the allowance is what stops."""
        monkeypatch.setitem(limits.LIMITS, "sign_in", limits.Limit(100, 60))

    def test_one_visitor_leaves_enough_for_another(self, discogs, new_browser, clock):
        first = new_browser("203.0.113.1")
        for _ in range(30):
            assert first.get(self.LOGIN).status_code == 200
        answer = first.get(self.LOGIN)
        assert refused(answer)
        second = new_browser("203.0.113.2")
        assert second.sign_in(discogs, "digger").headers["location"] == "https://world.example/"
        clock[0] += int(answer.headers["retry-after"])
        assert first.get(self.LOGIN).status_code == 200

    def test_the_whole_site_stays_under_the_ceiling(self, discogs, new_browser, clock):
        for n in range(discogs_client.CEILING):
            assert new_browser(f"203.0.113.{n}").get(self.LOGIN).status_code == 200
        answer = new_browser("198.51.100.1").get(self.LOGIN)
        assert refused(answer)
        assert len(discogs.requests) == discogs_client.CEILING == 50
        clock[0] += int(answer.headers["retry-after"])
        assert new_browser("198.51.100.1").get(self.LOGIN).status_code == 200


class TestVisitorAddress:
    def client(self, app, caller="127.0.0.1"):
        return TestClient(app, client=(caller, 50000))

    def visitors(self, client, *headers):
        """How many of these calls pass when one call per visitor is allowed."""
        return [client.get("/api/search/unified?q=house", headers=h).status_code for h in headers]

    @pytest.fixture(autouse=True)
    def one_call(self, monkeypatch):
        monkeypatch.setitem(limits.LIMITS, "search", limits.Limit(calls=1, seconds=60))

    @pytest.fixture()
    def app(self):
        from packages.api.main import app
        return app

    def test_told_by_our_own_proxy(self, app):
        a, b = {"X-Real-IP": "203.0.113.1"}, {"X-Real-IP": "203.0.113.2"}
        assert self.visitors(self.client(app), a, b, a) == [200, 200, 429]

    def test_not_told_by_anyone_else(self, app):
        a, b = {"X-Real-IP": "203.0.113.1"}, {"X-Real-IP": "203.0.113.2"}
        assert self.visitors(self.client(app, "198.51.100.4"), a, b) == [200, 429]

    def test_an_invalid_address_is_ignored(self, app):
        assert self.visitors(self.client(app), {"X-Real-IP": "x"}, {"X-Real-IP": "y" * 5000}) == [200, 429]

    def test_one_ipv6_network_is_one_visitor(self, app):
        a, b, c = ({"X-Real-IP": ip} for ip in ("2001:db8::1", "2001:db8::2", "2001:db8:0:1::1"))
        assert self.visitors(self.client(app), a, b, c) == [200, 429, 200]

    def test_an_ipv4_address_written_as_ipv6_is_itself(self, app):
        a, b, same = ({"X-Real-IP": ip} for ip in (
            "::ffff:203.0.113.1", "::ffff:203.0.113.2", "203.0.113.1"))
        assert self.visitors(self.client(app), a, b, same) == [200, 200, 429]

    def test_a_forwarded_address_alone_is_not_the_visitor(self, app):
        client = self.client(ProxyHeadersMiddleware(app))
        a, b = {"X-Forwarded-For": "203.0.113.1"}, {"X-Forwarded-For": "203.0.113.2"}
        assert self.visitors(client, a, {**b, "X-Real-IP": "x"}) == [200, 429]

    def test_behind_the_forwarded_header_handling_of_uvicorn(self, app):
        """uvicorn replaces the caller by the last forwarded address, a shared proxy."""
        client = self.client(ProxyHeadersMiddleware(app))
        a = {"X-Real-IP": "203.0.113.1", "X-Forwarded-For": "203.0.113.1, 198.51.100.9"}
        b = {"X-Real-IP": "203.0.113.2", "X-Forwarded-For": "203.0.113.2, 198.51.100.9"}
        assert self.visitors(client, a, b, a) == [200, 200, 429]
        outside = self.client(ProxyHeadersMiddleware(app), "198.51.100.4")
        assert self.visitors(outside, {**a, "X-Real-IP": "203.0.113.7"}, {**b, "X-Real-IP": "203.0.113.8"}) == [200, 429]
