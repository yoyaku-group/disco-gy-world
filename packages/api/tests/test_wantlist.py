"""The wantlist heart: Discogs first, then our copy, for the signed-in visitor only."""

import pytest

from packages.api import discogs_client


@pytest.fixture()
def digger(discogs, new_browser):
    browser = new_browser()
    browser.sign_in(discogs, "digger")
    return browser


def test_nothing_without_a_session(discogs, new_browser):
    browser = new_browser()
    assert browser.get("/api/wantlist/ids").status_code == 401
    assert browser.put("/api/wantlist/1005").status_code == 401
    assert browser.delete("/api/wantlist/1005").status_code == 401
    assert discogs.requests == []


def test_add_then_read_then_remove(discogs, digger):
    assert digger.put("/api/wantlist/1009").json() == {"status": "added", "release_id": 1009}
    assert digger.get("/api/wantlist/ids").json() == {"ids": [1009]}
    assert discogs.wants["digger"] == [{"id": 1009}]

    assert digger.delete("/api/wantlist/1009").json() == {"status": "removed", "release_id": 1009}
    assert digger.get("/api/wantlist/ids").json() == {"ids": []}
    assert discogs.wants["digger"] == []


def test_only_releases_of_our_catalogue(discogs, digger):
    """A change costs a call of the site's allowance: only for what the site shows."""
    before = len(discogs.requests)
    assert digger.put("/api/wantlist/123456").status_code == 404
    assert digger.delete("/api/wantlist/123456").status_code == 404
    assert len(discogs.requests) == before
    assert digger.get("/api/wantlist/ids").json() == {"ids": []}


def test_removing_what_discogs_no_longer_has(discogs, digger):
    digger.put("/api/wantlist/1007")
    discogs.wants["digger"] = []
    assert digger.delete("/api/wantlist/1007").status_code == 200
    assert digger.get("/api/wantlist/ids").json() == {"ids": []}


@pytest.mark.parametrize("status,expected", [(401, 409), (403, 409), (404, 404), (429, 429), (500, 502)])
def test_discogs_refuses(discogs, digger, status, expected):
    discogs.fail["/wants/"] = status
    answer = digger.put("/api/wantlist/1005")
    assert answer.status_code == expected
    assert ("retry-after" in answer.headers) == (expected == 429)
    assert "digger" not in answer.text and "discogs.com" not in answer.text
    assert digger.get("/api/wantlist/ids").json() == {"ids": []}
    # The session goes on, whatever Discogs says, and the visitor can end it.
    assert digger.me["authenticated"] is True
    assert digger.post("/api/auth/logout-everywhere").status_code == 200
    assert digger.me["authenticated"] is False


def test_two_visitors_do_not_mix(discogs, digger, new_browser):
    friend = new_browser()
    friend.sign_in(discogs, "friend")
    digger.put("/api/wantlist/1005")
    friend.put("/api/wantlist/1006")
    friend.delete("/api/wantlist/1005")
    assert digger.get("/api/wantlist/ids").json() == {"ids": [1005]}
    assert friend.get("/api/wantlist/ids").json() == {"ids": [1006]}
    assert discogs.wants == {"digger": [{"id": 1005}], "friend": [{"id": 1006}]}


def test_a_name_with_special_characters_stays_in_its_place(discogs, new_browser):
    browser = new_browser()
    browser.sign_in(discogs, "a/../b?c#d")
    assert browser.put("/api/wantlist/1005").status_code == 200
    assert discogs.requests[-1].url.raw_path == b"/users/a%2F..%2Fb%3Fc%23d/wants/1005"


def test_how_a_request_is_signed(monkeypatch):
    monkeypatch.setattr(discogs_client, "DISCOGS_CONSUMER_KEY", "ckey")
    monkeypatch.setattr(discogs_client, "DISCOGS_CONSUMER_SECRET", "csecret")
    header = discogs_client._oauth_header(token="atok", token_secret="asec")
    assert header.startswith("OAuth ")
    assert 'oauth_consumer_key="ckey"' in header
    assert 'oauth_signature="csecret%26asec"' in header
    assert 'oauth_signature_method="PLAINTEXT"' in header
    assert 'oauth_token="atok"' in header
