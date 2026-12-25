"""Every input has a type, a range and a length."""

import pytest

HUGE = "9" * 30
LONG = "a" * 1000

NAMES = ["/api/artists/{}/releases", "/api/artists/{}/timeline", "/api/labels/{}/releases",
         "/api/labels/{}/genres", "/api/genres/{}", "/api/cities/{}", "/api/cities/{}/artists",
         "/api/cities/{}/labels"]
PAGES = ["/api/artists/The Persuader/releases", "/api/labels/Svek/releases", "/api/releases",
         "/api/cities/detroit/artists", "/api/cities/detroit/labels"]
IDS = ["/api/recommendations/{}", "/api/crate-neighbors/{}"]
TEXTS = [("/api/search", "q"), ("/api/search/unified", "q"), ("/api/artwork", "ids"),
         ("/api/shops", "city"), ("/api/cities", "country"), ("/api/cities", "genre"),
         ("/api/releases/community-rankings", "sort")] + [
             ("/api/releases", name) for name in ("genre", "style", "country", "label", "q")]
NUMBERS = [("/api/search/unified?q=a", "limit"), ("/api/shops", "limit"), ("/api/cities", "min_releases"),
           ("/api/recommendations/1", "limit"), ("/api/crate-neighbors/1", "limit"),
           ("/api/releases/community-rankings", "limit"), ("/api/releases", "year_min"),
           ("/api/releases", "year_max")] + [(p, n) for p in PAGES for n in ("limit", "offset")]


def ask(client, path, name, value):
    joiner = "&" if "?" in path else "?"
    return client.get(f"{path}{joiner}{name}={value}")


@pytest.mark.parametrize("path", NAMES)
def test_long_names(client, path):
    assert client.get(path.format(LONG)).status_code == 422


@pytest.mark.parametrize("path", IDS)
@pytest.mark.parametrize("value", ["abc", "-1", "0", "1.5", HUGE])
def test_release_ids(client, path, value):
    assert client.get(path.format(value)).status_code == 422


@pytest.mark.parametrize("path,name", TEXTS)
def test_long_texts(client, path, name):
    assert ask(client, path, name, LONG).status_code == 422


@pytest.mark.parametrize("path,name", NUMBERS)
@pytest.mark.parametrize("value", ["abc", "-1", "1.5", HUGE])
def test_numbers(client, path, name, value):
    assert ask(client, path, name, value).status_code == 422


@pytest.mark.parametrize("name,value", [
    ("lat", "91"), ("lat", "nan"), ("lat", "inf"), ("lng", "-181"), ("lng", "abc"),
    ("radius", "-1"), ("radius", "nan"), ("radius", "1e300"), ("vinyl", "perhaps"),
])
def test_places(client, name, value):
    params = {"lat": "52.5", "lng": "13.4", name: value}
    assert client.get("/api/shops", params=params).status_code == 422


@pytest.mark.parametrize("ids,status", [
    ("", 400), (",,,", 400), ("abc", 400), ("-1", 400), ("0", 400), (HUGE, 400), ("²", 400),
    (",".join(str(n) for n in range(1, 27)), 400),
])
def test_artwork_ids(client, ids, status):
    assert client.get("/api/artwork", params={"ids": ids}).status_code == status


def test_artwork_skips_what_is_not_an_id(client):
    answer = client.get("/api/artwork", params={"ids": f"1,abc,-5,{HUGE},1", "cached_only": True})
    assert (answer.status_code, answer.json()["requested"]) == (200, 1)


@pytest.mark.parametrize("value", ["abc", "-1", "0", "1.5", HUGE])
def test_wantlist_ids(discogs, new_browser, value):
    browser = new_browser()
    browser.sign_in(discogs, "digger")
    before = len(discogs.requests)
    assert browser.put(f"/api/wantlist/{value}").status_code == 422
    assert browser.delete(f"/api/wantlist/{value}").status_code == 422
    assert len(discogs.requests) == before


@pytest.mark.parametrize("path", ["/api/recommendations/personal", "/api/collection", "/api/collection/wantlist"])
@pytest.mark.parametrize("value", ["abc", "-1", "1.5", HUGE])
def test_personal_pages(discogs, new_browser, path, value):
    browser = new_browser()
    browser.sign_in(discogs, "digger")
    assert browser.get(path, params={"limit": value}).status_code == 422


@pytest.mark.parametrize("name", ["oauth_token", "oauth_verifier", "denied"])
def test_sign_in_answers(discogs, new_browser, name):
    assert new_browser().get("/api/auth/discogs/callback", params={name: LONG}).status_code == 422


@pytest.mark.parametrize("text", ["%", "_", "%25%a%a%a%a%a%a%a%a%", "'; DROP TABLE releases; --", '"', "\\"])
def test_search_characters_are_only_characters(client, text):
    data = client.get("/api/search/unified", params={"q": text}).json()
    assert data["artists"] == [] and data["labels"] == []
    for name in ("q", "label", "style"):
        assert client.get("/api/releases", params={name: text}).json()["total"] == 0
    assert client.get("/api/releases").json()["total"] > 0


def test_search_still_finds_parts_of_names(client):
    data = client.get("/api/search/unified", params={"q": "suade"}).json()
    assert [a["name"] for a in data["artists"]] == ["The Persuader"]
