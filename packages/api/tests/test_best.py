"""The order of a search in the archive."""
import pytest

from packages.api import best
from packages.api.routes import world
from packages.pipeline.world_archive import build

# id, master, year, artist, title, label, reference, video
ROWS = [
    (1, 0, 1970, "Blue Monday Band", "Others", "Small", "S1", ""),
    (2, 20, 1988, "New Order", "Blue Monday 1988", "Factory", "FAC 73R", ""),
    (3, 30, 1983, "New Order", "Blue Monday", "Factory", "FAC 73", ""),
    (4, 30, 1983, "New Order", "Blue Monday", "Rough Trade", "RTD 1", "abcdefghijk~30~Blue Monday"),
    (5, 30, 1995, "New Order", "Blue Monday", "London", "LON 1", ""),
    (6, 0, 2001, "Someone", "Blue Monday", "Tiny", "T1", ""),
    (7, 0, 2001, "Björk", "Début", "Blue", "B1", ""),
]


@pytest.fixture
def search(client, tmp_path, monkeypatch):
    folder = tmp_path / "rows"
    folder.mkdir()
    (folder / "r00.tsv").write_text("\n".join(
        f"{i}\t{master}\t1\t{year}\tUK\tElectronic\tDisco\tVinyl\tLP\t{artist}\t{title}\t{label}\t{catno}\t{video}"
        for i, master, year, artist, title, label, catno, video in ROWS))
    build(folder, tmp_path / "world.db", sample=7)
    monkeypatch.setenv("WORLD_ARCHIVE", str(tmp_path / "world.db"))

    def get(**query):
        result = client.get("/api/v1/releases", params={"sort": "best", **query})
        assert result.status_code == 200, result.text
        return result.json()
    return get


def found(answer):
    return [item["id"] for item in answer["items"]]


def test_the_record_asked_for_comes_first_and_once_before_its_other_pressings(search):
    # The best known record of that title, with the pressing that plays; then the others; its other pressings last.
    assert found(search(q="blue monday")) == [4, 6, 1, 2, 3, 5]


def test_an_artist_and_a_title_together_name_one_record(search):
    assert found(search(q="Blue Monday New Order"))[0] == 4


def test_a_reference_finds_its_own_pressing_with_the_music_of_the_record(search):
    answer = search(q="fac 73")
    assert found(answer)[0] == 3
    assert answer["items"][0]["videos"][0]["id"] == "abcdefghijk"


def test_a_reference_without_a_number_is_first_of_all_a_word():
    row = {"id": 1, "master": 0, "year": 1999, "artist": "Someone", "title": "Else", "label": "Tiny", "catno": "Love", "played": 1}
    titled = {**row, "id": 2, "title": "Love", "catno": "T 2"}
    assert best.order([row, titled], "love") == [2, 1]
    assert best.order([titled, {**row, "catno": "Love 7"}], "love 7") == [1, 2]


@pytest.mark.parametrize("path", ["releases?genre=disco", "releases?master=30", "releases?q=monday"])
def test_every_list_gives_a_silent_pressing_the_videos_of_its_record(search, client, path):
    answer = client.get("/api/v1/" + path).json()
    played = {item["id"]: [v["id"] for v in item["videos"]] for item in answer["items"]}
    assert played[5] == ["abcdefghijk"] and not played.get(2)
    assert client.get("/api/v1/releases/5").json()["videos"] == []  # the sheet of a pressing says its own


def test_accents_do_not_count(search):
    assert found(search(q="bjork debut")) == [7]


def all_pages(search, **query):
    seen, cursor = [], None
    for _ in range(10):
        answer = search(**query, **({"cursor": cursor} if cursor else {}))
        seen += found(answer)
        cursor = answer["next"]
        if not cursor:
            return seen
    raise AssertionError("it never ends")


@pytest.mark.parametrize("pool", [3000, 3, 1])
@pytest.mark.parametrize("limit", [1, 2, 30])
def test_every_pressing_comes_once_page_after_page(search, monkeypatch, pool, limit):
    monkeypatch.setattr(best, "POOL", pool)
    assert sorted(all_pages(search, q="blue monday", limit=limit)) == [1, 2, 3, 4, 5, 6]
    assert sorted(all_pages(search, q="blue monday", limit=limit, year_min=1995)) == [5, 6]


@pytest.mark.parametrize("sort", ["best", "newest"])
@pytest.mark.parametrize("limit", [1, 30])
@pytest.mark.parametrize("pool", [3000, 1])
def test_each_filter_of_a_search(search, monkeypatch, sort, limit, pool):
    monkeypatch.setattr(best, "POOL", pool)
    for filters, numbers in (
            ({"genre": "disco"}, [6, 5, 4, 3, 2, 1]), ({"genre": "house"}, []),
            ({"genre": "disco", "year_min": 1983, "year_max": 1988}, [4, 3, 2]),
            ({"year_max": 1983}, [4, 3, 1]), ({"master": 30}, [5, 4, 3]),
            ({"master": 30, "genre": "disco", "year_min": 1990}, [5]), ({"genre": "disco", "mode": "listen"}, [4])):
        seen = all_pages(search, q="blue monday", sort=sort, limit=limit, **filters)
        assert (sorted(seen, reverse=True) if sort == "best" else seen) == numbers, filters


@pytest.mark.parametrize("sort", ["best", "newest"])
def test_a_search_among_what_is_on_sale_gives_the_same_as_everywhere(search, monkeypatch, sort):
    sale = {n: {"state": "buy", "has_audio": False} for n in (2, 3, 5, 7)} | {4: {"state": "gone", "has_audio": False}}
    monkeypatch.setattr(world, "offers", lambda shop, rows=None: sale)
    everywhere = [n for n in all_pages(search, q="blue monday", sort=sort) if n in (2, 3, 5)]
    for limit in (1, 2, 30):
        stocked = all_pages(search, q="blue monday", sort=sort, mode="available", limit=limit)
        assert sorted(stocked) == sorted(everywhere) and (sort == "best" or stocked == [5, 3, 2])
    assert found(search(q="Bjork DEBUT", sort=sort, mode="available")) == [7]
    assert found(search(q="blue monday", sort=sort, mode="available", genre="disco", year_max=1990)) in ([3, 2], [2, 3])
    assert "played" not in search(q="debut", sort=sort, mode="available")["items"][0]


def test_the_filters_still_hold(search):
    assert found(search(q="blue monday", year_min=1983, year_max=1983)) == [4, 3]
    assert found(search(q="blue monday", mode="listen")) == [4]


def test_without_words_there_is_nothing_to_look_for(client, search):
    assert client.get("/api/v1/releases?sort=best").status_code == 422
    assert search(q="!!!")["items"] == []
