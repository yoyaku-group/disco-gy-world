"""The page of the years narrowed by country and format, over a tiny catalogue."""
import sqlite3

import pytest

from packages.pipeline.world_archive import build, form

# release, master, year, country, genres, styles, formats, videos
ROWS = [
    (1, 10, 1988, "US", "Electronic", "House", "Vinyl", 1),
    (2, 10, 1988, "UK", "Electronic", "House", "Vinyl", 0),
    (3, 10, 1989, "US", "Electronic", "House", "CD", 0),
    (4, 0, 1988, "US", "Electronic", "House", "Vinyl", 0),
    (5, 20, 1988, "US", "Electronic", "House", "Cassette", 3),
    (6, 20, 1988, "US", "Electronic", "House", "CD|Vinyl", 3),
    (7, 0, 1988, "", "Electronic", "House", "Box Set", 0),
    (8, 0, 0, "US", "Electronic", "House", "Vinyl", 0),
    (9, 30, 1988, "US", "Electronic|Pop", "House", "Vinyl", 1),
    (10, 30, 1988, "US", "Electronic|Pop", "House", "Vinyl", 1),
]


@pytest.fixture
def get(client, tmp_path, monkeypatch):
    folder = tmp_path / "rows"
    folder.mkdir()
    (folder / "r00.tsv").write_text("\n".join(
        f"{rid}\t{master}\t1\t{year}\t{country}\t{genres}\t{styles}\t{formats}\tLP\tTest\tNight {rid}\tLabel\tR{rid}\t"
        + "|".join(["abcdefghijk~30~Title"] * clips) for rid, master, year, country, genres, styles, formats, clips in ROWS))
    target = tmp_path / "world.db"
    build(folder, target, sample=len(ROWS))
    monkeypatch.setenv("WORLD_ARCHIVE", str(target))

    def ask(path, status=200):
        answer = client.get("/api/v1/" + path)
        assert answer.status_code == status, answer.text
        return answer.json()

    ask.target = target
    return ask


HOUSE = "releases?genre=house&year_min=1988&year_max=1988"


def listed(answer):
    return [item["id"] for item in answer["items"]]


def test_counts_by_country_and_format(get):
    counts = {(country, kind): (n, heard) for country, kind, n, heard in get("facets?genre=house&year=1988")["counts"]}
    assert counts == {("US", "vinyl"): (5, 4), ("UK", "vinyl"): (1, 1), ("US", "cassette"): (1, 1), ("", "other"): (1, 0)}
    assert get("facets?genre=house&year=1950")["counts"] == get("facets?genre=nothing&year=1988")["counts"] == []
    get("facets?genre=house", 422)


def test_the_most_wanted_first_and_each_record_once(get):
    works = [item["master"] or item["id"] for item in get(HOUSE + "&sort=wanted")["items"]]
    assert works == [20, 10, 4, 7, 30]  # the hit of pop music stands back in a club genre
    paged, cursor = [], ""
    while cursor is not None:
        answer = get(f"{HOUSE}&sort=wanted&limit=2{cursor and '&cursor=' + cursor}")
        paged += [item["master"] or item["id"] for item in answer["items"]]
        cursor = answer["next"]
    assert paged == works


def test_narrowed(get):
    assert listed(get(HOUSE + "&country=UK")) == [2]
    british = get(HOUSE + "&country=UK&sort=wanted")
    assert listed(british) == [2]
    assert len(british["items"][0]["videos"]) == 1  # of the American pressing of the same record
    assert listed(get(HOUSE + "&country=UK&mode=listen")) == [2]
    assert listed(get(HOUSE + "&country=US&format=vinyl")) == [10, 9, 6, 4, 1]
    assert listed(get(HOUSE + "&country=US&format=vinyl&mode=listen")) == [10, 9, 6, 1]
    first = get(HOUSE + "&country=US&format=vinyl&limit=2")
    assert listed(first) == [10, 9] and first["next"] == "1988-9"
    assert listed(get(HOUSE + "&country=US&format=vinyl&limit=2&cursor=1988-9")) == [6, 4]
    assert listed(get(HOUSE + "&country=Atlantis")) == []
    assert listed(get(HOUSE + "&format=cassette&mode=available")) == []


@pytest.mark.parametrize("path", [
    "releases?country=US", "releases?genre=house&country=US", "releases?genre=house&year_min=1988&sort=wanted",
    HOUSE + "&country=US&q=night", HOUSE + "&format=8-track", HOUSE + "&sort=price"])
def test_only_a_genre_in_one_year_can_be_narrowed(get, path):
    get(path, 422)


def test_the_catalogue_before_this_one(get):
    """It goes on as it was: no choice to show, and the lists without one."""
    with sqlite3.connect(get.target) as db:
        db.executescript("DROP TABLE facet; DROP TABLE facet_name;")
    assert get("facets?genre=house&year=1988") == {"counts": [], "available": 0}
    assert len(listed(get(HOUSE))) == 8
    get(HOUSE + "&country=US", 503)


@pytest.mark.parametrize("names, kind", [
    ("Vinyl", "vinyl"), ("CD|Vinyl", "vinyl"), ("Shellac", "shellac"), ("CDr", "cd"), ("Cassette|CD", "cd"),
    ("File", "file"), ("Box Set", "other"), ("", "other")])
def test_what_a_visitor_calls_the_format(names, kind):
    assert form(names) == kind
