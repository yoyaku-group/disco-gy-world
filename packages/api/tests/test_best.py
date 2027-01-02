"""The order of a search in the archive."""
import pytest

from packages.api import best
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


@pytest.mark.parametrize("path", ["releases?genre=disco", "releases?master=30", "releases?q=monday"])
def test_every_list_gives_a_silent_pressing_the_videos_of_its_record(search, client, path):
    answer = client.get("/api/v1/" + path).json()
    played = {item["id"]: [v["id"] for v in item["videos"]] for item in answer["items"]}
    assert played[5] == ["abcdefghijk"] and not played.get(2)
    assert client.get("/api/v1/releases/5").json()["videos"] == []  # the sheet of a pressing says its own


def test_accents_do_not_count(search):
    assert found(search(q="bjork debut")) == [7]


@pytest.mark.parametrize("pool", [3000, 3])
def test_every_pressing_comes_once_page_after_page(search, monkeypatch, pool):
    monkeypatch.setattr(best, "POOL", pool)
    seen, cursor = [], None
    for _ in range(10):
        answer = search(q="blue monday", limit=2, **({"cursor": cursor} if cursor else {}))
        seen += found(answer)
        cursor = answer["next"]
        if not cursor:
            break
    assert sorted(seen) == [1, 2, 3, 4, 5, 6]


def test_the_filters_still_hold(search):
    assert found(search(q="blue monday", year_min=1983, year_max=1983)) == [4, 3]
    assert found(search(q="blue monday", mode="listen")) == [4]


def test_without_words_there_is_nothing_to_look_for(client, search):
    assert client.get("/api/v1/releases?sort=best").status_code == 422
    assert search(q="!!!")["items"] == []
