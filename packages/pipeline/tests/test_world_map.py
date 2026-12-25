"""The files that the map gives to the site: where the genres stand, what the files say, where it comes from."""

import argparse
import csv
import gzip
import importlib
import json
import math
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from collections import Counter
from functools import lru_cache
from random import Random
from xml.etree import ElementTree

import pytest

from packages.pipeline.world_map import __main__ as command
from packages.pipeline.world_map import layout, output, picture, places
from packages.pipeline.world_map.counts import open_releases

from .world_map_example import DAY, EXAMPLE, OLD, ROOT, copy, database, read, releases, rows, run, write

FILES = ("map.json", "genres.json", "cities.json", "style_map.json")
SHOP = ROOT / "packages" / "api" / "shop"


@pytest.fixture(scope="module", autouse=True)
def placed_once():
    """The same graph gives the same places (tested below), so each one is only worked out once."""
    place = lru_cache(output.place)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(output, "place", lambda *graph: place(*map(tuple, graph)))
        yield


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    """The files of the example, built with an invented database of releases."""
    folder = copy(tmp_path_factory.mktemp("map"))
    (folder / "reference" / "release_counts.json").unlink()
    path = database(folder / "releases.db")
    assert run("build", folder, "--output", folder / "site", "--date", DAY, "--database", path) == 0
    return folder


@pytest.fixture
def folder(tmp_path):
    return copy(tmp_path / "map")


def build(folder, *more):
    assert run("build", folder, "--output", folder / "site", "--date", DAY, *more) == 0
    return folder / "site"


# --- 1. The places -------------------------------------------------------------------------
# The ground is worked out here again, point by point on a grid, to check the program with
# something else than its own geometry.

STEP = 0.4


def ground(points, reach=layout.REACH):
    """For each point of a grid, the rank of the nearest hill."""
    nearest = {}
    for i, (x, z) in enumerate(points):
        for a in range(math.floor((x - reach) / STEP), math.ceil((x + reach) / STEP) + 1):
            for b in range(math.floor((z - reach) / STEP), math.ceil((z + reach) / STEP) + 1):
                away = math.hypot(a * STEP - x, b * STEP - z)
                if away < min(reach, nearest.get((a, b), (reach,))[0]):
                    nearest[a, b] = away, i
    return {spot: i for spot, (_, i) in nearest.items()}


def regions(owner):
    """The separate pieces of ground of each owner."""
    waiting, found = set(owner), {}
    while waiting:
        edge = [waiting.pop()]
        size, mine = 0, owner[edge[0]]
        while edge:
            a, b = edge.pop()
            size += 1
            for spot in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
                if spot in waiting and owner[spot] == mine:
                    waiting.discard(spot)
                    edge.append(spot)
        found.setdefault(mine, []).append(size)
    return found


def frontiers(owner):
    """How long two owners touch, in units of the map."""
    found = Counter()
    for (a, b), mine in owner.items():
        for spot in ((a + 1, b), (a, b + 1)):
            if owner.get(spot, mine) != mine:
                found[frozenset((mine, owner[spot]))] += STEP
    return found


def obeys(points, family_of, links):
    closest = min(math.dist(a, b) for i, a in enumerate(points) for b in points[:i])
    assert closest >= 6, "two hills are too close"
    land = {spot: family_of[i] for spot, i in ground(points).items()}
    pieces = regions(land)
    assert sorted(pieces) == sorted(set(family_of))
    assert all(len(found) == 1 for found in pieces.values()), "a family is in several pieces"
    touch = frontiers(land)
    assert all(touch[frozenset((f, f + 1))] >= 2 for f in range(max(family_of))), "neighbours do not touch"
    linked = sum(math.dist(points[a], points[b]) for a, b in links) / len(links)
    pairs = [math.dist(a, b) for i, a in enumerate(points) for b in points[:i]]
    assert linked < 0.6 * sum(pairs) / len(pairs), "links do not bring genres together"


def fits(points):
    """Seen whole, upright on a phone or on a wide screen, two hills never touch under a finger."""
    width, height = (max(p[axis] for p in points) - min(p[axis] for p in points) + 6 for axis in (0, 1))
    closest = min(math.dist(a, b) for i, a in enumerate(points) for b in points[:i])
    for across, down in ((390, 844), (1440, 900)):
        assert closest * min(across / width, down / height) >= 24, f"too small on {across} x {down}"


def test_the_map_of_the_example(site):
    drawn = read(site / "site", "map.json")
    families = [family["id"] for family in drawn["families"]]
    at = {genre["slug"]: i for i, genre in enumerate(drawn["genres"])}
    points = [(genre["x"], genre["z"]) for genre in drawn["genres"]]
    family_of = [families.index(genre["family"]) for genre in drawn["genres"]]
    assert families == [row["id"] for row in sorted(rows(site, "families.csv"), key=lambda row: int(row["order"]))]
    obeys(points, family_of, [(at[link["from"]], at[link["to"]]) for link in drawn["links"]])
    fits(points)
    owner = ground(points)
    for rank, family in enumerate(drawn["families"]):
        spot = round(family["x"] / STEP), round(family["z"] / STEP)
        assert family_of[owner[spot]] == rank, f"the name of {family['id']} is on the ground of another family"


def invented_graph(sizes, bridges):
    """Families of these sizes: each one hangs together, most bridges lead to the family next door."""
    dice = Random(12)
    family_of = [f for f, size in enumerate(sizes) for _ in range(size)]
    links = {(max(start, g - 1 - int(dice.random() * 3)), g)
             for start, g in ((family_of.index(f), g) for g, f in enumerate(family_of)) if g > start}
    while len(links) < len(family_of) - len(sizes) + bridges:
        a, b = sorted(int(dice.random() * len(family_of)) for _ in range(2))
        if family_of[b] - family_of[a] in (1, 1 + int(dice.random() * 4)):
            links.add((a, b))
    return family_of, sorted(links), [1 + int(5 * dice.random() ** 2) for _ in family_of]


@pytest.mark.parametrize("sizes, bridges", [
    ([18, 4, 14, 5, 9, 12, 4, 16, 8, 11, 6, 13, 10], 110),      # as large as the real map: 130 genres
    ([4] * 10, 14),
    ([4, 18, 5], 6),
    ([5], 3),
])
def test_other_maps_obey_the_same_rules(sizes, bridges):
    if len(sizes) == 1:
        family_of, links, hills = [0] * 5, [(0, 1), (1, 2), (2, 3), (3, 4), (0, 4)], [5, 4, 3, 2, 1]
        points = layout.place(family_of, links, hills)
        assert len(regions(dict.fromkeys(ground(points), 0))[0]) == 1
    else:
        family_of, links, hills = invented_graph(sizes, bridges)
        points = layout.place(family_of, links, hills)
        obeys(points, family_of, links)
    fits(points)


@pytest.mark.parametrize("points, family_of, said", [
    ([(0, 0), (5.9, 0)], [0, 0], ["two hills are 5.90 units apart, the least is 6"]),
    ([(0, 0), (7, 0), (14, 0)], [0, 1, 0], ["family 1 is in several pieces"]),
    ([(0, 0), (30, 0)], [0, 1], ["families 1 and 2 do not touch"]),
    ([(0, 0), (5, 0), (30, 0)], [0, 0, 1], ["two hills are 5.00 units apart, the least is 6",
                                            "families 1 and 2 do not touch"]),
    ([(0, 0), (7, 0)], [0, 1], []),
    ([(0, 0), (7, 0), (14, 0), (0, 8), (7, 8), (14, 8)], [0, 0, 0, 1, 1, 1], []),       # four hills meet in a point
])
def test_what_makes_a_map_wrong(points, family_of, said):
    assert layout.faults(points, family_of) == said


def test_a_wrong_map_is_refused(folder, capsys, monkeypatch):
    monkeypatch.setattr(layout, "faults", lambda points, family_of: ["it is wrong"])
    monkeypatch.setattr(layout, "STARTS", 1)
    monkeypatch.setattr(output, "place", layout.place)
    assert run("build", folder, "--output", folder / "site") == 1
    assert "no map obeys every rule. Last tries: it is wrong" in capsys.readouterr().err
    assert not (folder / "site").exists()


def test_the_names_of_the_families_do_not_cover_each_other():
    """On a small phone, all of the map in view: DESIGN.md, section 6."""
    family_of, links, hills = invented_graph([18, 4, 14, 5, 9, 12, 4, 16, 8, 11, 6, 13, 10], 110)
    points = output.place(family_of, links, hills)
    names = ["A family with a name that is long"] * 13
    spots = output._middles(points, family_of, names)
    owner = ground(points)
    assert [family_of[owner[round(x / STEP), round(z / STEP)]] for x, z in spots] == list(range(13))
    width, height = (max(p[axis] for p in points) - min(p[axis] for p in points) + 7 for axis in (0, 1))
    pixels = min(390 / width, 664 / height)

    def covering(spots):
        return [(a, b) for i, a in enumerate(spots) for b in spots[:i]
                if abs(a[0] - b[0]) * pixels < 8 * len(names[0]) and abs(a[1] - b[1]) * pixels < 18]

    assert covering(output._middles(points, family_of, [""] * 13)), "each one in the middle would not do"
    assert not covering(spots)


# --- 2. The places that visitors know ---------------------------------------------------------

@pytest.fixture
def online(folder, monkeypatch):
    """The example as the site itself: this is the build that writes down the places."""
    monkeypatch.setattr(command, "SITE", (folder / "site").resolve())
    monkeypatch.setattr(command, "SHOP", folder / "shop")
    build(folder)
    return folder


def spots(folder, name="site"):
    return {genre["slug"]: (genre["x"], genre["z"]) for genre in read(folder / name, "map.json")["genres"]}


def moved(before, after):
    return {slug: math.dist(before[slug], after[slug]) for slug in before.keys() & after.keys()
            if before[slug] != after[slug]}


def lawful(folder):
    drawn = read(folder / "site", "map.json")
    families = [family["id"] for family in drawn["families"]]
    at = {genre["slug"]: i for i, genre in enumerate(drawn["genres"])}
    obeys([(genre["x"], genre["z"]) for genre in drawn["genres"]],
          [families.index(genre["family"]) for genre in drawn["genres"]],
          [(at[link["from"]], at[link["to"]]) for link in drawn["links"]])


def edit(folder, name, change):
    write(folder, name, change(rows(folder, name)))


def add_genre(folder, slug="newquay", family="harbour", friends=("harbour", "deepquay")):
    """One more genre, with all that a genre needs."""
    genre = {**rows(folder, "genres.csv")[0], "slug": slug, "name": slug.title(), "family": family, "year": "2005",
             "also": "", "discogs_styles": "", "shop_styles": ""}
    edit(folder, "genres.csv", lambda all_: [*all_, genre])
    edit(folder, "links.csv", lambda all_: [*all_, *(
        {"from": friend, "to": slug, "year": "2005", "reason": f"From {friend} to {slug}", "evidence": "x"}
        for friend in friends)])
    edit(folder, "records.csv", lambda all_: [*all_, *(
        {**all_[0], "genre": slug, "order": str(i), "artist": f"{slug} {i}", "title": f"{slug} {i}", "video": "",
         "discogs_id": str(9_000_000 + i)} for i in range(4))])
    kept = folder / "reference" / "release_counts.json"     # the genre has no Discogs style, so nothing to count
    counts = json.loads(kept.read_text(encoding="utf-8"))
    counts["genres"][slug] = {"styles": [], "releases": 0}
    kept.write_text(json.dumps(counts), encoding="utf-8")


def test_a_corrected_year_or_the_order_of_the_lines_moves_nothing(folder):
    """Even on a map that is drawn for the first time."""
    before = spots(build(folder).parent)
    lines = rows(folder, "genres.csv")
    next(line for line in lines if line["slug"] == "darktunnel")["year"] = "1991"
    Random(1).shuffle(lines)
    write(folder, "genres.csv", lines)
    build(folder)
    listed = [genre["slug"] for genre in read(folder / "site", "map.json")["genres"]]
    assert listed.index("darktunnel") < listed.index("tunnel"), "its rank in the family has changed"
    assert spots(folder) == before


@pytest.mark.parametrize("family, friends", [
    ("harbour", ("harbour", "deepquay")), ("lantern", ("lantern", "echolantern")), ("frost", ("frost", "thaw"))])
def test_a_new_genre_does_not_move_the_others(online, capsys, family, friends):
    before = spots(online)
    add_genre(online, family=family, friends=friends)
    capsys.readouterr()
    build(online)
    after = spots(online)
    assert after.keys() - before.keys() == {"newquay"}
    assert max(moved(before, after).values(), default=0) < places.NOTICED
    lawful(online)
    said = capsys.readouterr().out
    assert "Places: 44 genres that visitors know, 1 new, 0 gone." in said and "MOVED" not in said
    # The map that is online now is the one to keep, and what check proves.
    assert run("check", online, "--output", online / "site") == 0
    build(online)
    assert spots(online) == after


def test_links_and_counts_move_nothing_once_online(online):
    before = spots(online)
    edit(online, "links.csv", lambda all_: [*all_, {**all_[0], "to": "thaw", "year": "2016", "reason": "One more"}])
    kept = online / "reference" / "release_counts.json"
    counts = json.loads(kept.read_text(encoding="utf-8"))
    counts["genres"]["thaw"]["releases"] = 10**6
    kept.write_text(json.dumps(counts), encoding="utf-8")
    build(online)
    assert {genre["slug"]: genre["size"] for genre in read(online / "site", "map.json")["genres"]}["thaw"] == 5
    assert spots(online) == before


def test_a_genre_that_changes_family_goes_there_alone(online, capsys):
    """The family it leaves stays, even if this genre stood in the middle of it."""
    before = spots(online)
    edit(online, "genres.csv", lambda all_: [{**row, "family": "frost"} if row["slug"] == "morningrise" else row
                                             for row in all_])
    build(online)
    lawful(online)
    far = {slug for slug, away in moved(before, spots(online)).items() if away > places.NOTICED}
    assert far == {"morningrise"}
    assert "MOVED more than 6 units: 1 of them. morningrise" in capsys.readouterr().out


def test_a_part_of_a_family_that_is_cut_off_comes_back():
    """Four hills in a row beside another family. The one before the last left, so the last one stands alone."""
    known = [(0.0, 0.0), (7.0, 0.0), (14.0, 0.0), (28.0, 0.0), (0.0, 8.0), (7.0, 8.0), (14.0, 8.0)]
    family_of = [0, 0, 0, 0, 1, 1, 1]
    assert layout.faults(known, family_of) == ["family 1 is in several pieces"]
    placed = places.keep(known, family_of, [(2, 3)], [1] * 7)
    assert layout.faults(placed, family_of) == []
    assert math.dist(placed[3], known[3]) > 6
    assert all(math.dist(placed[i], known[i]) < 2 for i in range(7) if i != 3)


def test_many_changes_one_after_the_other_keep_a_lawful_map():
    family_of, links, hills = invented_graph([5, 7, 4, 9, 6], 10)
    at = list(output.place(family_of, links, hills))
    dice = Random(4)
    for step in range(15):
        family = int(dice.random() * 5)
        links = [*links, (family_of.index(family), len(at)), (int(dice.random() * len(at)), len(at))]
        family_of, hills = [*family_of, family], [*hills, 1 + step % 5]
        after = places.keep([*at, None], family_of, links, hills)
        assert max(math.dist(a, b) for a, b in zip(at, after)) < places.NOTICED
        at = after
    obeys(at, family_of, links)


def test_a_family_without_a_hill_asks_for_a_new_map(online, capsys):
    before = spots(online)
    edit(online, "families.csv", lambda all_: [*all_, {**all_[0], "id": "fog", "name": "Fog", "order": "99",
                                                       "text": "Fog."}])
    add_genre(online, "fogbell", "fog")
    assert run("build", online, "--output", online / "site") == 1
    assert "family 11 has no hill on the map yet. To draw the whole map again" in capsys.readouterr().err
    assert spots(online) == before
    build(online, "--new-places")
    lawful(online)
    assert "MOVED more than 6 units" in capsys.readouterr().out
    assert run("check", online, "--output", online / "site") == 0


def test_families_in_another_order_ask_for_a_new_map():
    row = [(0.0, 0.0), (7.0, 0.0), (14.0, 0.0)]
    assert places.keep(row, [0, 1, 2], [], [1, 1, 1]) == row
    with pytest.raises(layout.CannotPlace, match="cannot stay where visitors know them: families 1 and 2 do not touch"):
        places.keep(row, [0, 2, 1], [], [1, 1, 1])


def test_a_trial_starts_from_the_places_of_the_site_and_leaves_them(online, capsys):
    kept = online / "reference" / "places.json"
    before = kept.read_bytes()
    assert {slug: (there["x"], there["z"]) for slug, there in json.loads(before)["places"].items()} == spots(online)
    add_genre(online)
    assert run("build", online, "--output", online / "trial", "--date", DAY) == 0
    assert kept.read_bytes() == before
    assert max(moved(spots(online), spots(online, "trial")).values(), default=0) < places.NOTICED
    assert run("check", online, "--output", online / "trial") == 0
    # The site itself is not built yet, and a place changed by hand is seen.
    assert run("check", online, "--output", online / "site") == 1
    capsys.readouterr()
    build(online)
    text = kept.read_text(encoding="utf-8")
    kept.write_text(text.replace('"x":', '"x":1', 1), encoding="utf-8")
    assert run("check", online, "--output", online / "site") == 1
    kept.write_text("<<<<<<< HEAD", encoding="utf-8")
    assert run("check", online, "--output", online / "site") == 1
    assert "places.json cannot be read. Take the last good one back from git" in capsys.readouterr().err


# --- 3. The files --------------------------------------------------------------------------

def fields(entry, wanted):
    assert {key: type(value) for key, value in entry.items()} == wanted


def test_fields_of_map_json(site):
    drawn = read(site / "site", "map.json")
    assert list(drawn) == ["meta", "families", "genres", "links", "moved", "start"]
    assert drawn["meta"] == {"version": 2, "generatedAt": DAY, "genres": 44, "links": 76, "records": 219}
    for family in drawn["families"]:
        fields(family, {"id": str, "name": str, "hue": int, "text": str, "x": float, "z": float})
    for genre in drawn["genres"]:
        fields(genre, {"slug": str, "name": str, "family": str, "year": int, "period": str, "x": float, "z": float,
                       "size": int, "releases": int})
    for link in drawn["links"]:
        fields(link, {"from": str, "to": str, "year": int})
    assert {genre["size"] for genre in drawn["genres"]} == {1, 2, 3, 4, 5}
    assert len(drawn["genres"]) == 44 and len(drawn["links"]) == 76


def test_the_first_screen_knows_the_first_walk(site):
    drawn, told = read(site / "site", "map.json"), read(site / "site", "genres.json")
    first = told["walks"][0]
    assert drawn["start"] == {"walk": first["id"], "stops": [stop["genre"] for stop in first["stops"]]}
    assert set(drawn["start"]["stops"]) <= {genre["slug"] for genre in drawn["genres"]}


def test_every_old_address_leads_somewhere(site):
    drawn = read(site / "site", "map.json")
    living = {genre["slug"] for genre in drawn["genres"]}
    old = (EXAMPLE / "reference" / "old_slugs.csv").read_text(encoding="utf-8").split()[1:]
    assert len(old) == 20
    assert all(slug in living or drawn["moved"][slug] in living for slug in old)
    assert not living & set(drawn["moved"])


def test_fields_of_genres_json(site):
    drawn, told = read(site / "site", "map.json"), read(site / "site", "genres.json")
    assert list(told) == ["genres", "walks"]
    assert list(told["genres"]) == [genre["slug"] for genre in drawn["genres"]]
    videos = Counter()
    for genre in told["genres"].values():
        fields(genre, {"birthplace": str, "also": list, "text": str, "next": list, "records": list})
        assert 4 <= len(genre["records"]) <= 6
        for record in genre["records"]:
            videos[record["video"] is None] += 1
            fields(record, {"artist": str, "title": str, "label": str, "year": int, "discogsId": int,
                            "video": type(record["video"]), "why": str})
            assert record["video"] is None or re.fullmatch(r"[\w-]{11}", record["video"])
    assert videos[False] == 132 and videos[True] == 87
    for walk in told["walks"]:
        fields(walk, {"id": str, "title": str, "text": str, "stops": list})
        assert 5 <= len(walk["stops"]) <= 7
        for stop in walk["stops"]:
            fields(stop, {"genre": str, "note": str})
            assert stop["genre"] in told["genres"]
    # The order of the CSV files is kept.
    first = [row["title"] for row in rows(site, "records.csv") if row["genre"] == "harbour"]
    assert [record["title"] for record in told["genres"]["harbour"]["records"]] == first
    stops = {}
    for row in rows(site, "walks.csv"):
        stops.setdefault(row["walk_id"], []).append(row["genre"])
    assert [(walk["id"], [stop["genre"] for stop in walk["stops"]]) for walk in told["walks"]] == list(stops.items())


def test_three_directions_from_each_genre(site):
    links = {(row["from"], row["to"]): row for row in rows(site, "links.csv")}
    born = {row["slug"]: int(row["year"]) for row in rows(site, "genres.csv")}
    at = {genre["slug"]: (genre["x"], genre["z"]) for genre in read(site / "site", "map.json")["genres"]}
    for slug, genre in read(site / "site", "genres.json")["genres"].items():
        steps = genre["next"]
        assert len({step["to"] for step in steps} - {slug}) == 3
        kinds = [step["kind"] for step in steps]
        assert len(set(kinds)) >= 2, f"{slug} only looks one way"
        assert kinds == sorted(kinds, key=lambda kind: kind == "near"), "a direction with a reason comes first"
        for step in steps:
            if step["kind"] == "after":
                link = links[slug, step["to"]]
                assert (step["year"], step["reason"]) == (int(link["year"]), link["reason"])
            elif step["kind"] == "before":
                link = links[step["to"], slug]
                assert (step["year"], step["reason"]) == (born[step["to"]], link["reason"])
            else:
                assert step == {"to": step["to"], "kind": "near", "reason": None}
                strangers = [s for s in at if s != slug and (s, slug) not in links and (slug, s) not in links]
                away = sorted(math.dist(at[slug], at[s]) for s in strangers)
                assert math.dist(at[slug], at[step["to"]]) <= away[2]
        ways = {"after": any(a == slug for a, _ in links), "before": any(b == slug for _, b in links)}
        assert all(kind in kinds for kind, there in ways.items() if there)


def test_cities_and_routes(site):
    file = read(site / "site", "cities.json")
    assert list(file) == ["cities", "routes"]
    for city in file["cities"]:
        fields(city, {"id": str, "name": str, "country": str, "lat": float, "lng": float, "genres": list,
                      "period": str, "text": str})
    name = {city["id"]: city["name"] for city in file["cities"]}
    born_in = {row["slug"]: row["birthplace"] for row in rows(site, "genres.csv")}
    links = {(row["to"], row["reason"]): row for row in rows(site, "links.csv")}
    assert len(file["routes"]) > 10
    for route in file["routes"]:
        fields(route, {"from": str, "to": str, "year": int, "genre": str, "reason": str})
        link = links[route["genre"], route["reason"]]
        assert (born_in[link["from"]], born_in[link["to"]]) == (name[route["from"]], name[route["to"]])
        assert route["from"] != route["to"] and route["year"] == int(link["year"])
        earlier = [link for link in links.values() if int(link["year"]) < route["year"]
                   and (born_in[link["from"]], born_in[link["to"]]) == (name[route["from"]], name[route["to"]])]
        assert not earlier, "the first one in time is the one to draw"
    ways = [(route["from"], route["to"]) for route in file["routes"]]
    assert len(ways) == len(set(ways))


def test_what_the_earth_view_lacks_is_said(folder, capsys):
    change = {"Port Amber": "Chicago and London", "Tinmouth": ""}
    edit(folder, "genres.csv", lambda all_: [{**row, "birthplace": change.get(row["birthplace"], row["birthplace"])}
                                             for row in all_])
    born = Counter(row["birthplace"] for row in rows(folder, "genres.csv"))
    assert run("check", folder) == 0
    said = capsys.readouterr().out
    build(folder)
    routes = read(folder / "site", "cities.json")["routes"]
    linked = {route[end] for route in routes for end in ("from", "to")}
    for told in (said, capsys.readouterr().out):
        assert f"Earth view: {len(routes)} routes between {len(linked)} of the 10 cities." in told
        assert f"no city of cities.csv, so without a route: Chicago and London ({born['Chicago and London']})\n" in told


def test_styles_of_the_shop(site):
    file = read(site / "site", "style_map.json")
    said = {row["style_slug"]: row for row in rows(site, "shop_styles.csv")}
    listed = (EXAMPLE / "reference" / "shop_styles.csv").read_text(encoding="utf-8").splitlines()[1:]
    assert [f"{s['slug']},{s['name']},{s['records']}" for s in file["styles"]] == listed
    for style in file["styles"]:
        fields(style, {"slug": str, "name": str, "records": int, "use": str, "genres": list})
        assert (style["use"], "|".join(style["genres"])) == (said[style["slug"]]["use"], said[style["slug"]]["genres"])


@pytest.mark.skipif(not (SHOP / "styles.py").exists(), reason="the shop package is not in this tree yet")
def test_the_shop_reads_exact_before_wide(site, tmp_path, monkeypatch):
    """The real reader of packages/api/shop, with the styles of the example beside it."""
    package = tmp_path / "shop_of_the_example"
    package.mkdir()
    (package / "__init__.py").touch()
    for file in (SHOP / "styles.py", SHOP / "text.py", site / "site" / "style_map.json"):
        shutil.copy(file, package)
    monkeypatch.syspath_prepend(tmp_path)
    genres_of = importlib.import_module("shop_of_the_example.styles").genres_of
    assert genres_of(["Machines"]) == ["copper", "signal", "frost"]                 # wide, and nothing else is there
    assert genres_of(["Machines", "Harbour"]) == ["harbour"]                        # exact wins
    assert genres_of(["Old Copper", "Machines"]) == ["copper", "coldcopper"]
    assert genres_of(["Merchandise"]) == genres_of(["Never Seen"]) == []


def test_weight_of_the_first_screen(site, folder, capsys):
    assert len(gzip.compress((site / "site" / "map.json").read_bytes(), 6)) <= 25 * 1024
    families = rows(folder, "families.csv")
    dice = Random(3)
    for family in families:
        family["text"] = "".join(chr(97 + int(26 * dice.random())) for _ in range(5000))
    write(folder, "families.csv", families)
    assert run("build", folder, "--output", folder / "site") == 1
    assert "bytes compressed, 25600 at most" in capsys.readouterr().err
    assert not (folder / "site").exists()


def test_the_date_is_the_one_of_the_last_change(folder):
    there = build(folder)
    before = {name: (there / name).read_bytes() for name in FILES}
    build(folder, "--date", "2027-03-01")
    assert {name: (there / name).read_bytes() for name in FILES} == before
    genres = rows(folder, "genres.csv")
    genres[0]["text"] = genres[0]["text"].replace("short", "long")
    write(folder, "genres.csv", genres)
    build(folder, "--date", "2027-03-01")
    assert read(there, "map.json")["meta"]["generatedAt"] == "2027-03-01"


def test_picture(site, tmp_path):
    drawn = read(site / "site", "map.json")
    picture.save(drawn, tmp_path / "map.svg")
    words = {text.text for text in ElementTree.parse(tmp_path / "map.svg").iter("{http://www.w3.org/2000/svg}text")}
    assert words == {entry["name"] for entry in drawn["genres"] + drawn["families"]}


# --- 4. The number of releases --------------------------------------------------------------

def test_releases_are_counted_in_the_database(site):
    genres = {genre["slug"]: genre for genre in read(site / "site", "map.json")["genres"]}
    for row in rows(site, "genres.csv"):
        exact = {style for style in row["discogs_styles"].split("|") if not style.startswith("~")}
        # A release with two styles of this genre counts once, one with only a wider style does not count.
        assert genres[row["slug"]]["releases"] == sum(bool(exact & set(styles)) for styles in releases())
    counted = sorted((genre["releases"], genre["size"]) for genre in genres.values() if genre["releases"])
    assert [size for _, size in counted] == sorted(size for _, size in counted), "more releases, larger hill"
    assert len(counted) == 37 and genres["harbour"]["releases"] == 4


def test_the_database_is_only_read(site):
    path = site / "releases.db"
    assert [file.name for file in site.iterdir() if file.name.startswith("releases.db")] == ["releases.db"]
    assert database(site / "again.db").read_bytes() == path.read_bytes()
    (site / "again.db").unlink()
    connection = open_releases(path)
    for query in ("SELECT slug FROM genres", "SELECT slug FROM taxonomy_bridge", "DELETE FROM releases"):
        with pytest.raises(sqlite3.DatabaseError, match="not authorized|prohibited"):
            connection.execute(query)
    connection.close()


def test_the_counts_are_kept_for_a_build_without_the_database(site):
    kept = (site / "reference" / "release_counts.json").read_bytes()
    assert kept == (EXAMPLE / "reference" / "release_counts.json").read_bytes()
    assert run("build", site, "--output", site / "without", "--date", DAY) == 0
    assert all((site / "without" / name).read_bytes() == (site / "site" / name).read_bytes() for name in FILES)
    shutil.rmtree(site / "without")


def test_kept_counts_that_no_longer_fit_are_refused(folder, capsys):
    genres = rows(folder, "genres.csv")
    genres[2]["discogs_styles"] = "Another Style"
    write(folder, "genres.csv", genres)
    assert run("build", folder, "--output", folder / "site") == 1
    assert "release_counts.json is older than the Discogs styles of deepquay. Build once with --database FILE" in \
        capsys.readouterr().err
    (folder / "reference" / "release_counts.json").unlink()
    assert run("build", folder, "--output", folder / "site") == 1
    assert "no database of releases, and no release_counts.json from an earlier build" in capsys.readouterr().err


def test_the_usual_database_is_used_when_it_is_there(folder, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(command, "DATABASE", database(tmp_path / "releases.db"))
    (folder / "reference" / "release_counts.json").unlink()
    build(folder)
    assert "counted now" in capsys.readouterr().out
    # One made for tests, with a few releases, must not shrink the map.
    small = sqlite3.connect(tmp_path / "small.db")
    small.execute("CREATE TABLE releases (styles TEXT)")
    small.execute("""INSERT INTO releases VALUES ('["Harbour"]')""")
    small.commit()
    small.close()
    monkeypatch.setattr(command, "DATABASE", tmp_path / "small.db")
    build(folder)
    assert "holds 1 releases, the kept counts come from" in capsys.readouterr().out
    assert read(folder / "site", "map.json") == read(EXAMPLE / "expected", "map.json")


# --- 5. Nothing from the map before it ------------------------------------------------------

opened, watching = [], []
sys.addaudithook(lambda event, args: opened.append(str(args[0]))
                 if watching and event in ("open", "sqlite3.connect") else None)


def test_the_files_of_version_1_are_never_opened(folder, tmp_path, monkeypatch):
    there = folder / "site"
    there.mkdir()
    for name in (*command.VERSION_1, "cities.json", "releases_preview.json"):
        (there / name).write_text(json.dumps({"meta": {"version": OLD}, "genres": [{"slug": OLD}], OLD: OLD}))
    path = database(tmp_path / "releases.db")
    watching.append(True)
    try:
        build(folder, "--database", path)
    finally:
        watching.clear()
    ours = [path for path in opened if "world_map" not in path and (str(folder) in path or str(ROOT) in path)]
    allowed = {str(folder / "input" / path.name) for path in (folder / "input").iterdir()}
    allowed |= {str(folder / "reference" / name)
                for name in ("old_slugs.csv", "shop_styles.csv", ".release_counts.json.new")}
    allowed |= {str(there / f".{name}.new") for name in FILES}
    # map.json: the date of an earlier build. There was none here.
    assert allowed - {str(there / "map.json")} <= set(ours) <= allowed | {str(there / "map.json")}
    for name in FILES:
        assert OLD not in (there / name).read_text(encoding="utf-8")
        assert (there / name).read_bytes() == (EXAMPLE / "expected" / name).read_bytes()
    assert all(OLD in (there / name).read_text() for name in command.VERSION_1), "they are for a person to delete"


def test_every_word_comes_from_the_csv_files(site):
    known = {"after", "before", "near", DAY}
    for part in ("input", "reference"):
        for path in (EXAMPLE / part).glob("*.csv"):
            with open(path, encoding="utf-8", newline="") as file:
                for cell in (cell for line in csv.reader(file) for cell in line):
                    known |= {cell, *cell.split("|")}
    names = {"meta", "families", "genres", "links", "moved", "walks", "cities", "routes", "styles", "note"}
    unknown = set()

    def look(value, field=None):
        if isinstance(value, dict):
            for key, entry in value.items():
                if field in ("genres", "moved"):
                    look(key)
                look(entry, key)
        elif isinstance(value, list):
            for entry in value:
                look(entry, None if field in names else field)
        elif isinstance(value, str) and value not in known:
            unknown.add(value)

    for name in FILES:
        file = read(site / "site", name)
        file.pop("note", None)      # two sentences of the program about style_map.json
        look(file)
    assert unknown == set()


# --- 6. The command ---------------------------------------------------------------------------

@pytest.mark.parametrize("name", FILES)
def test_same_files_on_every_machine(site, name):
    assert (site / "site" / name).read_bytes() == (EXAMPLE / "expected" / name).read_bytes()


@pytest.mark.parametrize("name, cells, said", [
    ("families.csv", {"hue": ""}, "touch and have nearly the same hue"),
    ("families.csv", {"letters": ""}, "cover each other on a phone"),
    ("release_counts.json", {}, 'no release carries the Discogs style "Harbour"'),
])
def test_remarks_on_the_drawn_map(folder, capsys, monkeypatch, name, cells, said):
    monkeypatch.setattr(command, "_read", lambda args, read_=command._read: read_(argparse.Namespace(
        **{**vars(args), "strict": False})))        # the example is smaller than the plan: two other remarks
    if "hue" in cells:
        edit(folder, name, lambda all_: [{**row, "hue": str(i)} for i, row in enumerate(all_)])
    elif cells:
        monkeypatch.setattr(output, "LINE", 200)        # with letters that high, no place is free
    else:
        kept = folder / "reference" / name
        counts = json.loads(kept.read_text(encoding="utf-8"))
        kept.write_text(json.dumps({**counts, "unknown": ["Harbour", "No Longer There"]}), encoding="utf-8")
    there = build(folder)
    told = capsys.readouterr().err
    assert said in told and "No Longer There" not in told
    assert run("build", folder, "--strict", "--output", folder / "strict") == 1
    assert "remark(s) on the drawn map. Nothing was written." in capsys.readouterr().err
    assert not (folder / "strict").exists()
    assert run("check", folder, "--output", there) == 0
    assert run("check", folder, "--strict", "--output", there) == 1


def test_the_command_from_the_root_of_the_repository(tmp_path):
    """Another process, another order of hashes, no database: the same files."""
    done = subprocess.run(
        [sys.executable, "-W", "error", "-m", "packages.pipeline.world_map", "build", "--date", DAY,
         "--input", EXAMPLE / "input", "--reference", EXAMPLE / "reference", "--output", tmp_path / "site"],
        cwd=ROOT, env={**os.environ, "PYTHONHASHSEED": "1"}, capture_output=True, text=True, timeout=300)
    assert done.returncode == 0, done.stderr
    assert "44 genres in 10 families" in done.stdout and "map.json" in done.stdout
    assert sorted(path.name for path in (tmp_path / "site").iterdir()) == sorted(FILES)
    for name in FILES:
        assert (tmp_path / "site" / name).read_bytes() == (EXAMPLE / "expected" / name).read_bytes()


def test_check_proves_what_is_on_the_site(folder, capsys):
    there = build(folder)
    assert run("check", folder, "--output", there) == 0
    (there / "world.json").write_text("{}")
    assert run("check", folder, "--output", there) == 1
    assert "files of version 1 are still in" in capsys.readouterr().err
    (there / "world.json").unlink()
    by_hand = (there / "cities.json").read_text(encoding="utf-8").replace("Port Amber", "Port Umber")
    (there / "cities.json").write_text(by_hand, encoding="utf-8")
    assert run("check", folder, "--output", there) == 1
    assert f"not what the CSV files give, build again: {there / 'cities.json'}" in capsys.readouterr().err


def test_a_trial_never_touches_the_shop(folder, monkeypatch):
    monkeypatch.setattr(command, "SITE", (folder / "data").resolve())
    monkeypatch.setattr(command, "SHOP", folder / "shop")
    build(folder)
    assert (folder / "site" / "style_map.json").exists() and not (folder / "shop").exists()
    assert run("build", folder, "--output", folder / "data") == 0       # the folder of the site
    assert (folder / "shop" / "style_map.json").exists() and not (folder / "data" / "style_map.json").exists()
