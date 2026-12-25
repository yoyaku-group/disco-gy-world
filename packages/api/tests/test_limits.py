"""Limits per visitor, work at the same time, and the shares of the Discogs allowance."""

import threading
import time

import pytest
from anyio import to_thread
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from fastapi import HTTPException
from fastapi.testclient import TestClient
from packages.api import artwork, db, limits


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(limits, "_now", lambda: now[0])
    return now


def refused(answer):
    return answer.status_code == 429 and int(answer.headers["retry-after"]) >= 1


def cover_path(ids):
    return "/api/artwork?ids=" + ",".join(str(n) for n in ids)


@pytest.fixture()
def covers(discogs, shelf):
    """Add releases of our catalogue that have a cover on Discogs; gives their ids."""

    def add(first, amount):
        ids = range(first, first + amount)
        discogs.releases.update({n: {"thumb": f"https://i.discogs.com/{n}.jpg"} for n in ids})
        shelf(*ids)
        return ids

    return add


@pytest.fixture()
def cached_covers(covers):
    """The same, already in our cache."""

    def add(first, amount):
        ids = covers(first, amount)
        with artwork._cache() as conn:
            conn.executemany(
                "INSERT OR REPLACE INTO artwork (release_id, thumb, status, fetched_at) "
                "VALUES (?, 'https://i.discogs.com/a.jpg', 'ok', ?)", [(n, time.time()) for n in ids])
            conn.commit()
        return ids

    return add


def use_up(browser, path, limit):
    for _ in range(limits.LIMITS[limit].calls):
        assert browser.get(path).status_code == 200
    answer = browser.get(path)
    assert refused(answer), answer.status_code
    return answer


class TestPerVisitor:
    @pytest.mark.parametrize("path,limit", [
        ("/api/search/unified?q=house", "search"),
        ("/api/search?q=house", "search"),
        ("/api/artwork?ids=1&cached_only=true", "artwork"),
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

    def test_wantlist_changes(self, discogs, new_browser, clock):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        for n in range(limits.LIMITS["wantlist"].calls):
            assert browser.put(f"/api/wantlist/{1000 + n}").status_code == 200
        assert refused(browser.put("/api/wantlist/1011"))
        # The limit follows the account, not the address.
        elsewhere = new_browser("203.0.113.99")
        elsewhere.sign_in(discogs, "digger")
        assert refused(elsewhere.put("/api/wantlist/1011"))

    def test_personal_recommendations(self, discogs, new_browser):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        use_up(browser, "/api/recommendations/personal", "personal")

    def test_a_lively_visit_passes(self, discogs, new_browser, clock, covers, cached_covers):
        """Two minutes of a quick visitor: every call the site makes for it.

        A genre every five seconds. Twice, ten covers that nobody has seen before;
        the others are in our cache, as almost all are after a few hours online.
        """
        covers(5000, 10), cached_covers(5010, 110), covers(5120, 10), cached_covers(5130, 110)
        browser = new_browser()
        for path in ("/api/auth/config", "/api/auth/me"):
            assert browser.get(path).status_code == 200
        browser.sign_in(discogs, "digger")
        assert browser.get("/api/recommendations/personal").status_code == 200
        for step in range(24):  # every five seconds
            clock[0] += 5
            first = 5000 + 10 * step
            panel = browser.get(cover_path(range(first, first + 10)))
            assert panel.status_code == 200 and panel.json()["resolved"] == 10, (step, panel.text)
            for path in (
                "/api/search/unified?q=ho&limit=6", "/api/search/unified?q=house&limit=6",
                "/api/labels/Svek/genres", "/api/artists/The Persuader/timeline",
            ):
                answer = browser.get(path)
                assert answer.status_code == 200, (step, path, answer.text)
            if step % 4 == 0:
                assert browser.put(f"/api/wantlist/{1000 + step // 4}").status_code == 200

    # The numbers of the next two are visits, not limits: they stay as they are
    # when a limit changes.

    def test_ten_people_behind_one_address_open_thirty_genres_each(
        self, new_browser, clock, cached_covers
    ):
        cached_covers(10_000, 300)
        browser = new_browser()
        for call in range(300):  # in two minutes
            first = 10_000 + 10 * (call % 30)
            answer = browser.get(cover_path(range(first, first + 10)))
            assert answer.status_code == 200, call
            assert answer.json()["resolved"] == 10
            clock[0] += 0.4

    def test_ten_people_behind_one_address_search_three_times_each(self, new_browser, clock):
        browser = new_browser()
        for call in range(120):  # four calls while typing a word, in one minute
            word = "deep house"[: 2 + 2 * (call % 4)]
            assert browser.get(f"/api/search/unified?q={word}").status_code == 200, call
            clock[0] += 0.5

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

    def test_a_cover_is_stored_while_others_are_read(self, new_browser, covers):
        covers(6400, 1)
        with artwork._cache() as reader:
            reader.execute("BEGIN")
            reader.execute("SELECT * FROM artwork").fetchall()
            assert new_browser().get(cover_path([6400])).json()["resolved"] == 1
        assert new_browser().get(cover_path([6400])).json()["artwork"]["6400"]["source"] == "cache"

    def test_the_first_covers_are_stored_together(self, monkeypatch, tmp_path):
        monkeypatch.setattr(artwork, "_CACHE_PATHS", [tmp_path / "new.db"])
        together, stored = threading.Barrier(8), []

        def store(n):
            together.wait(30)
            with artwork._cache() as conn:
                conn.execute("INSERT INTO artwork VALUES (?, NULL, NULL, 'missing', 0)", (n,))
                conn.commit()
            stored.append(n)

        threads = [threading.Thread(target=store, args=(n,)) for n in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(60)
        assert sorted(stored) == list(range(8))

    def test_searches_take_turns(self, client, monkeypatch):
        turns = limits.Turns(working=1, waiting=0, each=1)
        monkeypatch.setitem(limits.TURNS, "search", turns)
        with turns.turn("somebody"):
            assert client.get("/api/search/unified?q=house").status_code == 503
            assert client.get("/api/labels/Svek/genres").status_code == 200
        assert client.get("/api/search/unified?q=house").status_code == 200


class TestDiscogsAllowance:
    def test_each_visitor_has_a_share_of_the_new_covers(self, discogs, new_browser, clock, covers):
        covers(6000, 60)
        first, second = new_browser("203.0.113.1"), new_browser("203.0.113.2")
        answers = [first.get(cover_path(range(n, n + 25))) for n in (6000, 6025)]
        assert answers[0].json()["resolved"] == len(discogs.requests) == 15
        assert refused(answers[1])
        # What is there is shown, with the time to ask for the rest.
        assert 1 <= answers[0].json()["retry_after"] <= 60
        assert first.get(cover_path(range(6000, 6015))).json()["resolved"] == 15

        # Another visitor of the same minute has all the rest of the site.
        assert second.get(cover_path(range(6050, 6060))).json()["resolved"] == 10
        discogs.collections["digger"] = [{"id": 1}]
        second.sign_in(discogs, "digger")
        assert second.get("/api/recommendations/personal").json()["collection_matched"] == 1
        assert second.put("/api/wantlist/1005").status_code == 200

        clock[0] += answers[0].json()["retry_after"]
        assert first.get(cover_path(range(6015, 6025))).json()["resolved"] == 10

    def test_only_releases_of_our_catalogue_are_asked_for(self, discogs, new_browser, covers):
        [known] = covers(6100, 1)
        discogs.releases[6101] = {"thumb": "https://i.discogs.com/a.jpg"}
        answer = new_browser().get(cover_path([known, 6101])).json()
        assert answer["artwork"]["6100"]["status"] == "ok"
        assert answer["artwork"]["6101"]["status"] == "missing"
        assert "retry_after" not in answer
        assert discogs.paths() == ["GET /releases/6100"]

    def test_the_releases_the_pages_bring_are_in_our_catalogue(self, discogs, new_browser):
        """GenrePanel takes them from the preview, which is not a part of the corpus."""
        with db.get_db() as conn:
            corpus = {row[0] for row in conn.execute("SELECT discogs_id FROM releases")}
        preview = sorted(db._preview_ids() - corpus)[0]
        new_browser().get(cover_path([preview]))
        assert discogs.paths() == [f"GET /releases/{preview}"]

    def test_one_visitor_leaves_enough_for_another(self, discogs, new_browser, covers):
        """The first one takes all there is to take, in the same minute."""
        covers(6200, 60)
        discogs.collections["archivist"] = [{"id": n} for n in range(1, 2000)]
        discogs.collections["digger"] = [{"id": 1}]
        first, second = new_browser("203.0.113.1"), new_browser("203.0.113.2")
        first.sign_in(discogs, "archivist")
        for n in range(6200, 6250, 10):
            first.get(cover_path(range(n, n + 10)))
        for n in range(40):
            first.put(f"/api/wantlist/{1000 + n % 12}")
        first.get("/api/recommendations/personal")
        for _ in range(40):
            first.get("/api/auth/discogs/login")
        taken = len(discogs.requests)
        assert taken == 30

        assert second.get(cover_path(range(6250, 6260))).json()["resolved"] == 10
        assert second.sign_in(discogs, "digger").headers["location"] == "https://world.example/"
        found = second.get("/api/recommendations/personal").json()
        assert (found["username"], found["collection_matched"]) == ("digger", 1)
        assert second.put("/api/wantlist/1005").status_code == 200
        assert len(discogs.requests) == taken + 10 + 4 + 2 + 1

    def test_covers_then_collections_stop_before_sign_in(self, discogs, new_browser, clock, covers):
        covers(6300, 60)
        discogs.collections["archivist"] = [{"id": n} for n in range(1, 2000)]
        discogs.wants["archivist"] = [{"id": n} for n in range(2000, 3000)]
        people = [new_browser(f"203.0.113.{n}") for n in range(4)]
        # Covers: twenty-five for the whole site.
        assert people[0].get(cover_path(range(6300, 6315))).json()["resolved"] == 15
        assert people[1].get(cover_path(range(6315, 6330))).json()["resolved"] == 10
        assert refused(people[2].get(cover_path([6350])))
        people[2].sign_in(discogs, "archivist")
        assert people[2].get("/api/recommendations/personal").status_code == 200
        assert len(discogs.requests) == 25 + 4 + 15
        # What is left is for sign-ins and hearts: no other collection now.
        assert people[3].sign_in(discogs, "digger").headers["location"] == "https://world.example/"
        assert refused(people[3].get("/api/recommendations/personal"))
        assert people[3].put("/api/wantlist/1005").status_code == 200
        assert people[2].put("/api/wantlist/1006").status_code == 200
        assert refused(people[3].put("/api/wantlist/1007"))
        assert len(discogs.requests) == 50  # Discogs grants sixty
        clock[0] += 61
        again = people[1].get(cover_path(range(6315, 6330))).json()
        assert again["resolved"] == 15 and again["artwork"]["6327"]["status"] == "ok"

    def test_the_whole_site_stays_under_the_ceiling(self, discogs, new_browser, covers):
        covers(7000, 500)
        for visitor in range(20):
            first = 7000 + visitor * 25
            new_browser(f"203.0.113.{visitor}").get(cover_path(range(first, first + 25)))
        assert len(discogs.requests) == 25

    def test_a_refusal_is_not_remembered_as_a_missing_cover(self, discogs, new_browser, covers):
        [release] = covers(8123, 1)
        discogs.fail["/releases/8123"] = 429
        browser = new_browser()
        assert refused(browser.get(cover_path([release])))
        discogs.fail.clear()
        assert browser.get(cover_path([release])).json()["artwork"]["8123"]["status"] == "ok"

    def test_an_unknown_release_is_remembered(self, discogs, new_browser, shelf):
        shelf(8124)
        browser = new_browser()
        for _ in range(2):
            assert browser.get(cover_path([8124])).json()["artwork"]["8124"]["status"] == "missing"
        assert len(discogs.requests) == 1

    def test_covers_do_not_hold_the_cache_while_discogs_answers(
        self, new_browser, monkeypatch, covers
    ):
        covers(8125, 2)
        fetch = artwork._fetch_one

        def fetch_and_write_elsewhere(*asked):
            with artwork._cache() as other:
                other.execute("PRAGMA busy_timeout = 0")
                other.execute("DELETE FROM artwork WHERE release_id = -1")
                other.commit()
            return fetch(*asked)

        monkeypatch.setattr(artwork, "_fetch_one", fetch_and_write_elsewhere)
        assert new_browser().get(cover_path([8125, 8126])).json()["resolved"] == 2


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
