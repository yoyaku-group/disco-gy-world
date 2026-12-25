"""Record covers: found, missing, and Discogs not answering."""

import httpx
import pytest

from packages.api import artwork

THUMB = "https://i.discogs.com/thumb.jpg"
COVER = "https://i.discogs.com/cover.jpg"
FOUND, NO_COVER, NO_ANSWER = 1, 2, 3


@pytest.fixture()
def discogs(monkeypatch, tmp_path):
    """Stand in for Discogs; gives the list of the records it was asked for."""
    monkeypatch.setattr(artwork, "_CACHE_PATHS", [tmp_path / "artwork_cache.db"])
    asked = []

    def answer(self, request):
        assert request.url.host == "api.discogs.com"
        release_id = int(request.url.path.removeprefix("/releases/"))
        asked.append(release_id)
        if release_id == NO_ANSWER:
            raise httpx.ConnectTimeout("no answer", request=request)
        images = [{"uri": COVER, "uri150": THUMB}] if release_id == FOUND else []
        return httpx.Response(200, json={"id": release_id, "images": images})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", answer)
    return asked


def covers(client, *ids, **params):
    r = client.get("/api/artwork", params={"ids": ",".join(map(str, ids)), **params})
    assert r.status_code == 200
    return r.json()["artwork"]


def test_a_cover_is_asked_once_then_remembered(client, discogs):
    found = {"thumb": THUMB, "cover": COVER, "status": "ok"}
    assert covers(client, FOUND) == {str(FOUND): {**found, "source": "discogs"}}
    assert covers(client, FOUND) == {str(FOUND): {**found, "source": "cache"}}
    assert discogs == [FOUND]


def test_a_record_without_cover_does_not_cost_the_others_theirs(client, discogs, shelf):
    shelf(NO_COVER)
    answer = covers(client, NO_COVER, FOUND)
    assert answer[str(NO_COVER)] == {
        "thumb": None, "cover": None, "status": "missing", "source": "discogs",
    }
    assert answer[str(FOUND)]["thumb"] == THUMB


def test_what_was_found_before_discogs_stopped_answering_is_kept(client, discogs):
    answer = covers(client, FOUND, NO_ANSWER)
    # The other record is left out, not called "missing": the page asks again later.
    assert list(answer) == [str(FOUND)] and answer[str(FOUND)]["thumb"] == THUMB


def test_discogs_is_not_asked_about_a_record_outside_the_catalogue(client, discogs):
    answer = covers(client, 987654)
    assert answer["987654"]["status"] == "missing" and answer["987654"]["source"] == "none"
    assert discogs == []


def test_cached_only_leaves_discogs_alone(client, discogs):
    assert covers(client, FOUND, cached_only=True) == {}
    assert discogs == []


@pytest.mark.parametrize("ids", ["", "a,b", ",".join(map(str, range(1, 27)))])
def test_no_record_or_too_many_records(client, discogs, ids):
    assert client.get("/api/artwork", params={"ids": ids}).status_code == 400
    assert discogs == []
