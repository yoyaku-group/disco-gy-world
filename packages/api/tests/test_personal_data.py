"""Recommendations, collection and taste profile: the signed-in visitor's own."""

import threading
from datetime import timedelta

import pytest

from packages.api import discogs_client, library, user_db

PERSONAL = ["/api/recommendations/personal", "/api/collection", "/api/collection/wantlist",
            "/api/collection/stats", "/api/taste-profile"]


def release(discogs_id, rating=0):
    return {"id": discogs_id, "rating": rating, "date_added": "2026-01-01T00:00:00-08:00",
            "basic_information": {"id": discogs_id}}


@pytest.fixture()
def digger(discogs, new_browser):
    discogs.collections["digger"] = [release(1, rating=5)]
    discogs.wants["digger"] = [release(3)]
    browser = new_browser("203.0.113.7")
    browser.sign_in(discogs, "digger")
    return browser


@pytest.fixture()
def later(monkeypatch):
    """Move the clock of our copies forward."""
    now, moved = library._now, [timedelta()]
    monkeypatch.setattr(library, "_now", lambda: now() + moved[0])

    def forward(**amount):
        moved[0] += timedelta(**amount)

    return forward


@pytest.fixture()
def friend(discogs, new_browser):
    discogs.collections["friend"] = [release(3)]
    browser = new_browser("203.0.113.8")
    browser.sign_in(discogs, "friend")
    return browser


@pytest.mark.parametrize("path", PERSONAL)
def test_nothing_for_a_stranger(discogs, digger, new_browser, path):
    before = len(discogs.requests)
    for params in ({}, {"discogs_username": "digger"}):
        assert new_browser().get(path, params=params).status_code == 401
    assert len(discogs.requests) == before


def test_recommendations_come_from_the_collection(digger):
    data = digger.get("/api/recommendations/personal").json()
    assert (data["collection_matched"], data["wantlist_matched"]) == (1, 1)
    # Release 1 has two neighbours; the one already in the wantlist is left out.
    assert [r["discogs_id"] for r in data["recommendations"]] == [1000]


@pytest.mark.parametrize("path", PERSONAL)
def test_a_name_in_the_address_changes_nothing(discogs, digger, friend, path):
    for browser in (digger, friend):
        browser.get("/api/recommendations/personal")
    own = digger.get(path).json()
    asked = digger.get(path, params={"discogs_username": "friend", "username": "friend", "user_id": 2})
    assert asked.json() == own
    assert friend.get(path).json() != own


def test_the_collection_carries_the_release_details(digger):
    digger.get("/api/recommendations/personal")
    data = digger.get("/api/collection").json()
    assert data["total"] == 1
    assert data["releases"][0]["title"] == "Stockholm"
    assert digger.get("/api/collection/wantlist").json()["releases"][0]["artist"] == "Josh Wink"
    stats = digger.get("/api/collection/stats").json()
    assert (stats["collection_count"], stats["wantlist_count"]) == (1, 1)
    assert stats["genre_distribution"]["Deep House"] == 1


def test_taste_profile(digger):
    data = digger.get("/api/taste-profile").json()
    assert (data["total_releases"], data["matched_in_db"]) == (1, 1)


def test_an_empty_collection(discogs, new_browser):
    browser = new_browser()
    browser.sign_in(discogs, "newcomer")
    data = browser.get("/api/recommendations/personal").json()
    assert data["recommendations"] == [] and data["message"]
    assert browser.get("/api/taste-profile").status_code == 200


def test_discogs_is_read_once_an_hour(discogs, digger, later):
    digger.get("/api/recommendations/personal")
    before = len(discogs.requests)
    digger.get("/api/recommendations/personal")
    digger.get("/api/taste-profile")
    assert len(discogs.requests) == before
    later(minutes=61)
    discogs.collections["digger"] = []
    assert digger.get("/api/recommendations/personal").json()["collection_matched"] == 0
    assert len(discogs.requests) == before + 2


def test_a_large_collection_reads_a_bounded_number_of_pages(discogs, new_browser):
    discogs.collections["archivist"] = [release(n) for n in range(1, 6001)]
    browser = new_browser()
    browser.sign_in(discogs, "archivist")
    before = len(discogs.requests)
    assert browser.get("/api/recommendations/personal").status_code == 200
    assert len(discogs.requests) - before <= library.COLLECTION_PAGES + library.WANTLIST_PAGES


@pytest.mark.parametrize("status,expected", [(401, 409), (403, 409), (404, 409), (429, 429), (500, 502)])
def test_discogs_refuses(discogs, digger, status, expected):
    discogs.fail["/collection/"] = status
    answer = digger.get("/api/recommendations/personal")
    assert answer.status_code == expected
    assert "digger" not in answer.text and "discogs.com" not in answer.text
    assert digger.me["authenticated"] is True


@pytest.mark.parametrize("status", [429, 500])
def test_a_failed_reading_is_not_repeated_at_once(discogs, digger, later, status):
    discogs.fail["/collection/"] = status
    digger.get("/api/recommendations/personal")
    before = len(discogs.requests)
    discogs.fail.clear()
    answer = digger.get("/api/recommendations/personal")
    assert answer.status_code == 429 and 0 < int(answer.headers["retry-after"]) <= 120
    assert len(discogs.requests) == before
    later(seconds=int(answer.headers["retry-after"]))
    assert digger.get("/api/recommendations/personal").json()["collection_matched"] == 1


@pytest.mark.parametrize("status", [429, 500])
def test_an_older_copy_serves_while_discogs_does_not_answer(discogs, digger, later, status):
    first = digger.get("/api/recommendations/personal").json()
    later(minutes=61)
    discogs.fail["/collection/"] = status
    for _ in range(2):
        assert digger.get("/api/recommendations/personal").json() == first
    discogs.fail["/collection/"] = 401
    later(minutes=3)
    assert digger.get("/api/recommendations/personal").status_code == 409


def test_one_reading_at_a_time_for_each_visitor(discogs, digger, friend, later, monkeypatch):
    """The others are answered at once: they do not wait for Discogs."""
    fetch, started, answer = discogs_client.fetch_collection, threading.Event(), threading.Event()

    def slow(username, *args, **kwargs):
        if username == "digger":
            started.set()
            assert answer.wait(60)
        return fetch(username, *args, **kwargs)

    monkeypatch.setattr(discogs_client, "fetch_collection", slow)

    def while_reading(expected):
        started.clear(), answer.clear()
        got = []
        reader = threading.Thread(
            target=lambda: got.append(digger.get("/api/recommendations/personal")))
        reader.start()
        try:
            assert started.wait(60)
            second = digger.get("/api/recommendations/personal")
            assert friend.get("/api/recommendations/personal").status_code == 200
        finally:
            answer.set()
            reader.join(60)
        assert got[0].status_code == 200
        assert second.status_code == expected
        return second

    assert int(while_reading(429).headers["retry-after"]) <= 10
    later(minutes=61)
    assert while_reading(200).json()["collection_matched"] == 1  # the copy we have
    assert discogs.paths().count("GET /users/digger/collection/folders/0/releases") == 2


def test_an_unreadable_wantlist_keeps_the_hearts(discogs, digger):
    digger.put("/api/wantlist/1007")
    discogs.fail["/wants"] = 500
    assert digger.get("/api/recommendations/personal").status_code == 200
    assert 1007 in digger.get("/api/wantlist/ids").json()["ids"]


def test_a_wantlist_refused_the_first_time_is_read_two_minutes_later(discogs, digger, later):
    discogs.fail["/wants"] = 429
    first = digger.get("/api/recommendations/personal").json()
    assert (first["collection_matched"], first["wantlist_matched"]) == (1, 0)
    assert digger.get("/api/wantlist/ids").json() == {"ids": []}
    before = len(discogs.requests)
    discogs.fail.clear()
    later(minutes=2)
    second = digger.get("/api/recommendations/personal").json()
    assert (second["collection_matched"], second["wantlist_matched"]) == (1, 1)
    assert digger.get("/api/wantlist/ids").json() == {"ids": [3]}
    assert discogs.paths()[before:] == ["GET /users/digger/wants"]


def test_leaving_while_discogs_answers_leaves_nothing_behind(discogs, digger, monkeypatch):
    fetch = discogs_client.fetch_collection

    def leave_then_fetch(*args, **kwargs):
        digger.delete("/api/auth/me")
        return fetch(*args, **kwargs)

    monkeypatch.setattr(discogs_client, "fetch_collection", leave_then_fetch)
    assert digger.get("/api/recommendations/personal").status_code == 401
    with user_db.get_user_db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM user_collection").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
