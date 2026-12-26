"""The CSV files of the map: what is refused, and how it is said."""

import unicodedata

import pytest

from packages.pipeline.world_map.check import read_world

from .world_map_example import EXAMPLE, copy, rows, run, write


@pytest.fixture
def folder(tmp_path):
    return copy(tmp_path / "map")


def line_of(folder, name, /, **cells):
    """Where the first row with these cells is: its rank among the rows, and its line in the file."""
    for i, row in enumerate(rows(folder, name)):
        if all(row[column] == value for column, value in cells.items()):
            return i, i + 2
    raise AssertionError(f"no such row in {name}: {cells}")


def change(folder, name, rank, /, **cells):
    lines = rows(folder, name)
    lines[rank].update(cells)
    write(folder, name, lines)


def refused(folder, capsys):
    """The errors of a run that must be refused."""
    assert run("check", folder) == 1
    said = capsys.readouterr().err
    assert "REFUSED" in said
    return said


def test_the_example_is_accepted(capsys):
    assert run("check", EXAMPLE) == 0
    told = capsys.readouterr()
    assert "44 genres in 10 families, 76 links, 219 records, 8 walks, 10 cities" in told.out
    # Only its size is not the one of the real map.
    assert told.err.splitlines() == ["remark: genres.csv: 44 genres, the plan is 110 to 140",
                                     "remark: links.csv: 76 links, the plan is 180 to 280"]


# --- unknown slugs ---------------------------------------------------------------------

@pytest.mark.parametrize("name, column", [
    ("links.csv", "from"), ("links.csv", "to"), ("records.csv", "genre"), ("walks.csv", "genre"),
    ("cities.csv", "genres"), ("city_links.csv", "genre"), ("moved.csv", "new_slug"), ("shop_styles.csv", "genres"),
])
def test_unknown_genre(folder, capsys, name, column):
    change(folder, name, 1, **{column: "harbuor"})
    assert f'error: {name} line 3: unknown genre "harbuor" in {column}. Is it "harbour"?' in refused(folder, capsys)


@pytest.mark.parametrize("written, hint", [
    ("Deep Quay", 'Write its slug, "deepquay"'),
    ("usharbour", 'It is now "harbour"'),
])
def test_unknown_genre_says_what_to_write(folder, capsys, written, hint):
    change(folder, "links.csv", 0, to=written)
    assert hint in refused(folder, capsys)


def test_unknown_family(folder, capsys):
    change(folder, "genres.csv", 0, family="harbor")
    assert 'genres.csv line 2: unknown family "harbor". Is it "harbour"?' in refused(folder, capsys)


def test_unknown_shop_style(folder, capsys):
    change(folder, "shop_styles.csv", 0, style_slug="birdtapes")
    said = refused(folder, capsys)
    assert 'unknown shop style "birdtapes". Is it "birdtape"?' in said
    assert 'the shop style "birdtape" has no line' in said


# --- duplicates ------------------------------------------------------------------------

@pytest.mark.parametrize("name, what", [
    ("families.csv", 'family "harbour"'), ("genres.csv", 'genre "harbour"'), ("links.csv", "the link harbour -> "),
    ("moved.csv", '"usharbour"'), ("shop_styles.csv", 'style "birdtape"'), ("cities.csv", 'city "portamber"'),
])
def test_the_same_line_twice(folder, capsys, name, what):
    lines = rows(folder, name)
    write(folder, name, [*lines, lines[0]])
    said = [line for line in refused(folder, capsys).splitlines() if what in line]
    assert any(f"{name} line {len(lines) + 2}" in line and "is there twice, first on line 2" in line for line in said)


@pytest.mark.parametrize("name, cells, said", [
    ("families.csv", {"name": "LANTERN"}, 'the name "Lantern"'),
    ("families.csv", {"order": "2"}, "order 2"),
    ("genres.csv", {"name": "QUAY SHUFFLE"}, 'the name "Quay Shuffle"'),
    ("records.csv", {"order": "2"}, 'order 2 of "harbour"'),
    ("walks.csv", {"order": "2"}, 'order 2 of walk "walk-1"'),
    ("walks.csv", {"genre": "birdtape"}, '"birdtape" in walk "walk-1"'),
    ("cities.csv", {"name": "Lanternhead"}, "the city Lanternhead"),
])
def test_a_value_that_line_3_has_too(folder, capsys, name, cells, said):
    change(folder, name, 0, **cells)
    assert f"{name} line 3: {said} is there twice, first on line 2" in refused(folder, capsys)


def test_a_slug_twice_in_one_cell(folder, capsys):
    change(folder, "cities.csv", 0, genres="harbour|deepquay|harbour")
    assert 'cities.csv line 2: "harbour" is there twice in genres' in refused(folder, capsys)


# --- routes between the cities ----------------------------------------------------------

@pytest.mark.parametrize("cells, said", [
    ({"from": "portambre"}, 'unknown city "portambre" in from. Is it "portamber"?'),
    ({"to": "nowhere"}, 'unknown city "nowhere" in to'),
    ({"from": "orrin", "to": "orrin"}, 'the route goes from "orrin" to itself'),
    ({"year": "1900"}, "loop in time: the route is of 1900"),
    ({"year": "soon"}, 'year is "soon", a number is needed'),
    ({"reason": ""}, "no reason"),
    ({"reason": "x" * 81}, "reason has 81 characters, 80 at most"),
    ({"reason": "<b>fast</b>"}, "reason holds HTML"),
])
def test_a_wrong_route(folder, capsys, cells, said):
    change(folder, "city_links.csv", 0, **cells)
    assert f"city_links.csv line 2: {said}" in refused(folder, capsys)


def test_the_same_route_twice(folder, capsys):
    lines = rows(folder, "city_links.csv")
    write(folder, "city_links.csv", [*lines, lines[0]])
    start, end = lines[0]["from"], lines[0]["to"]
    assert (f"city_links.csv line {len(lines) + 2}: the route {start} -> {end} is there twice, first on line 2"
            in refused(folder, capsys))


def test_a_route_without_evidence_is_a_remark(folder, capsys):
    change(folder, "city_links.csv", 0, evidence="")
    assert run("check", folder) == 0
    assert "remark: city_links.csv line 2: no evidence" in capsys.readouterr().err


# --- loops in time ---------------------------------------------------------------------

def test_link_from_a_younger_genre(folder, capsys):
    rank, line = line_of(folder, "links.csv", **{"from": "harbour", "to": "echolantern"})
    change(folder, "links.csv", rank, **{"from": "echolantern", "to": "harbour"})
    assert (f'links.csv line {line}: loop in time: "echolantern" appeared in 1979, it cannot lead to "harbour", '
            "which appeared in 1978") in refused(folder, capsys)


def test_link_before_its_genre_exists(folder, capsys):
    change(folder, "links.csv", 0, year="1960")
    assert 'loop in time: the link is of 1960, "harbour" appeared in 1978' in refused(folder, capsys)


def test_loop_among_genres_of_the_same_year(folder, capsys):
    for slug in ("wickstep", "tunnel", "steelparade"):
        change(folder, "genres.csv", line_of(folder, "genres.csv", slug=slug)[0], year="1990")
    loop = [("wickstep", "tunnel"), ("tunnel", "steelparade"), ("steelparade", "wickstep")]
    kept = [line for line in rows(folder, "links.csv") if (line["from"], line["to"]) not in loop]
    new = [{**kept[0], "from": a, "to": b, "year": "1991", "reason": f"From {a} to {b}"} for a, b in loop]
    write(folder, "links.csv", kept + new)
    assert "loop in time: steelparade -> wickstep -> tunnel -> steelparade" in refused(folder, capsys)


# --- links, texts, records, cities, addresses --------------------------------------------

@pytest.mark.parametrize("left", [0, 1])
def test_genre_without_two_links(folder, capsys, left):
    lines = rows(folder, "links.csv")
    mine = [line for line in lines if "liquidtunnel" in (line["from"], line["to"])]
    write(folder, "links.csv", [line for line in lines if line not in mine[left:]])
    _, line = line_of(folder, "genres.csv", slug="liquidtunnel")
    assert f'genres.csv line {line}: "liquidtunnel" has {left} link' in refused(folder, capsys)


@pytest.mark.parametrize("name, column", [
    ("families.csv", "text"), ("genres.csv", "text"), ("genres.csv", "name"), ("genres.csv", "period"),
    ("links.csv", "reason"), ("records.csv", "title"), ("records.csv", "why"), ("walks.csv", "note"),
    ("cities.csv", "text"), ("cities.csv", "period"),
])
def test_missing_text(folder, capsys, name, column):
    change(folder, name, 2, **{column: "  "})
    assert f"{name} line 4: no {column}" in refused(folder, capsys)


@pytest.mark.parametrize("column", ["walk_title", "walk_text"])
def test_walk_without_its_title_or_text(folder, capsys, column):
    lines = [{**line, column: ""} if line["walk_id"] == "walk-1" else line for line in rows(folder, "walks.csv")]
    write(folder, "walks.csv", lines)
    assert f"walks.csv line 2: no {column}" in refused(folder, capsys)


@pytest.mark.parametrize("name, column, most", [
    ("genres.csv", "text", 320), ("links.csv", "reason", 60), ("records.csv", "why", 80), ("walks.csv", "note", 140),
    ("cities.csv", "text", 220),
])
def test_text_too_long(folder, capsys, name, column, most):
    change(folder, name, 0, **{column: "é" * most})
    assert run("check", folder) == 0
    change(folder, name, 0, **{column: "é" * (most + 1)})
    assert f"{name} line 2: {column} has {most + 1} characters, {most} at most" in refused(folder, capsys)


def test_record_twice(folder, capsys):
    first, last = rows(folder, "records.csv")[0], rows(folder, "records.csv")[-1]
    change(folder, "records.csv", -1, discogs_id=first["discogs_id"])
    said = refused(folder, capsys)
    assert f"the record with discogs_id {first['discogs_id']} is there twice, first on line 2" in said
    # Another pressing of the same record is the same record.
    change(folder, "records.csv", -1,
           discogs_id=last["discogs_id"], artist=first["artist"].upper(), title=first["title"])
    assert f"{first['title']}\" is there twice, first on line 2" in refused(folder, capsys)


def test_genre_without_a_record(folder, capsys):
    write(folder, "records.csv", [line for line in rows(folder, "records.csv") if line["genre"] != "thaw"])
    assert '"thaw" has no record in records.csv' in refused(folder, capsys)


def test_city_without_a_genre(folder, capsys):
    change(folder, "cities.csv", 3, genres="")
    assert "cities.csv line 5: the city Tinmouth has no genre" in refused(folder, capsys)


def test_old_address_without_a_destination(folder, capsys):
    write(folder, "moved.csv", rows(folder, "moved.csv")[1:])
    assert 'moved.csv: the old address "usharbour" has no destination' in refused(folder, capsys)


def test_address_of_a_living_genre_cannot_move(folder, capsys):
    change(folder, "moved.csv", 0, old_slug="harbour")
    assert '"harbour" is a genre of the new map, its address must not move' in refused(folder, capsys)


@pytest.mark.parametrize("genres, use, said", [
    ("harbour", "none", 'use is "none" with 1 genres'),
    ("", "exact", 'use is "exact" with 0 genres'),
    ("harbour", "broad", 'use is "broad", it must be one of exact, wide, none'),
    ("harbour|tunnel|frost|velvet", "wide", "4 genres, 3 at most"),
])
def test_use_of_a_shop_style(folder, capsys, genres, use, said):
    change(folder, "shop_styles.csv", 0, genres=genres, use=use)
    assert f"shop_styles.csv line 2: {said}" in refused(folder, capsys)


@pytest.mark.parametrize("name, cells, said", [
    ("families.csv", {"hue": "360"}, "hue is 360, it must be from 0 to 359"),
    ("families.csv", {"id": "Quay Sounds"}, 'id "Quay Sounds": lowercase letters, digits and - only'),
    ("families.csv", {"id": "quay"}, 'families.csv line 2: family "quay" has no genre'),
    ("links.csv", {"to": "harbour"}, '"harbour" is linked with itself'),
    ("walks.csv", {"walk_title": "Another title"}, 'walk "walk-1" has 2 different walk_title'),
    ("genres.csv", {"slug": "Harbour House"}, 'slug "Harbour House": lowercase letters and digits only'),
    ("genres.csv", {"year": "late 70s"}, 'year is "late 70s", a number is needed'),
    ("cities.csv", {"lat": "912"}, "lat is 912.0, it must be from -90 to 90"),
    ("records.csv", {"video": "not a video"}, 'video "not a video" is not the id of a YouTube video'),
    ("genres.csv", {"name": "Salt &amp; Sea"}, "name holds HTML"),
    ("walks.csv", {"note": "Listen to <b>this</b>"}, "note holds HTML"),
    ("genres.csv", {"name": "Salt &#38; Sea"}, "name holds HTML"),
    ("genres.csv", {"name": "Har\u200bbour"}, "name holds a character that nobody sees (U+200B)"),
    ("genres.csv", {"also": "\u202eabc"}, "also holds a character that nobody sees (U+202E)"),
    ("records.csv", {"title": "Low\x07 Tide"}, "title holds a character that nobody sees (U+0007)"),
    ("records.csv", {"video": "é" * 11}, "is not the id of a YouTube video"),
    ("genres.csv", {"name": "x" * 41}, "name has 41 characters, 40 at most"),
    ("families.csv", {"name": "x" * 41}, "name has 41 characters, 40 at most"),
    ("cities.csv", {"name": "x" * 41}, "name has 41 characters, 40 at most"),
])
def test_a_cell_that_the_site_cannot_use(folder, capsys, name, cells, said):
    change(folder, name, 0, **cells)
    assert said in refused(folder, capsys)


@pytest.mark.parametrize("name", ["Drum & Bass", "R&B", "drum&bass", "house&parade", "dub&reggae", "A <3 B", "x" * 40])
def test_a_name_that_only_looks_like_html(folder, name):
    change(folder, "genres.csv", 0, name=name)
    assert run("check", folder) == 0


# --- the files themselves ----------------------------------------------------------------

def test_missing_file(folder, capsys):
    (folder / "input" / "links.csv").unlink()
    said = refused(folder, capsys)
    assert "links.csv: the file is missing" in said
    assert "has 0 link" not in said     # what follows from it is not repeated for each genre


PLAN = ["genres.csv: 44 genres, the plan is 110 to 140", "links.csv: 76 links, the plan is 180 to 280"]
MISTAKES = {        # one in each file, that no other file is needed to see
    "families.csv": ({"hue": "360"}, "hue is 360"), "genres.csv": ({"year": "abc"}, 'year is "abc"'),
    "links.csv": ({"reason": ""}, "no reason"), "moved.csv": ({"old_slug": ""}, "no old_slug"),
    "shop_styles.csv": ({"use": "broad"}, 'use is "broad"'), "records.csv": ({"why": ""}, "no why"),
    "walks.csv": ({"note": ""}, "no note"), "cities.csv": ({"text": ""}, "no text"),
}


@pytest.mark.parametrize("name", MISTAKES)
@pytest.mark.parametrize("harm", ["missing", "header", "closed"])
def test_a_file_that_cannot_be_read_hides_nothing(folder, name, harm):
    """What is wrong in the seven others is said, and nothing is said against them because of it."""
    path = folder / "input" / name
    if harm == "missing":
        path.unlink()
    elif harm == "header":
        path.write_text("x" + path.read_text(encoding="utf-8"), encoding="utf-8")
    else:                                               # a folder of that name: like a file one may not open
        path.unlink()
        path.mkdir()
    _, problems = read_world(folder / "input", folder / "reference")
    assert [error.split(":")[0] for error in problems.errors] == [name]
    assert set(problems.remarks) <= set(PLAN)
    others = {other: wrong for other, wrong in MISTAKES.items() if other != name}
    for other, (cells, _) in others.items():
        change(folder, other, 0, **cells)
    _, problems = read_world(folder / "input", folder / "reference")
    for other, (_, said) in others.items():
        assert any(error.startswith(f"{other} line 2: {said}") for error in problems.errors), other


@pytest.mark.parametrize("name", ["old_slugs.csv", "shop_styles.csv"])
def test_a_reference_that_lacks_blames_no_other_file(folder, name):
    (folder / "reference" / name).unlink()
    _, problems = read_world(folder / "input", folder / "reference")
    assert problems.errors == [f"{name}: the file is missing"]
    assert problems.remarks == PLAN


def test_what_other_files_prove_is_still_said_when_one_lacks(folder):
    (folder / "input" / "walks.csv").unlink()
    change(folder, "genres.csv", 1, family="harbor")
    change(folder, "links.csv", 0, to="nowhere")
    write(folder, "records.csv", [line for line in rows(folder, "records.csv") if line["genre"] != "thaw"])
    _, problems = read_world(folder / "input", folder / "reference")
    said = "\n".join(problems.errors)
    assert 'unknown family "harbor"' in said and 'unknown genre "nowhere"' in said and '"thaw" has no record' in said


def test_links_that_turn_in_a_circle_are_seen_without_the_genres(folder):
    (folder / "input" / "genres.csv").unlink()
    first = rows(folder, "links.csv")[0]
    write(folder, "links.csv", [*rows(folder, "links.csv"), {**first, "from": first["to"], "to": first["from"]}])
    _, problems = read_world(folder / "input", folder / "reference")
    assert any("loop in time" in error for error in problems.errors)


def test_missing_column(folder, capsys):
    lines = rows(folder, "links.csv")
    write(folder, "links.csv", [{k: v for k, v in line.items() if k != "reason"} for line in lines])
    said = refused(folder, capsys)
    assert "links.csv: column missing: reason. The first line must be: from,to,year,reason,evidence" in said


@pytest.mark.parametrize("text, said", [
    ("old_slug,new_slug,why,why\nlamps,lantern,same sound,-\n", "moved.csv: two columns have the same name"),
    ('old_slug,new_slug,why\nlamps,lantern,"same sound\n', "moved.csv line 2: not readable as CSV"),
    ("old_slug,new_slug,why\n", "moved.csv: no line under the header"),
    ("", "moved.csv: column missing: old_slug, new_slug, why"),
])
def test_file_that_cannot_be_read(folder, capsys, text, said):
    (folder / "input" / "moved.csv").write_text(text, encoding="utf-8")
    assert said in refused(folder, capsys)


def test_line_with_a_comma_too_many(folder, capsys):
    path = folder / "input" / "moved.csv"
    path.write_text(path.read_text(encoding="utf-8") + "lamps,lantern,same sound, new name\n", encoding="utf-8")
    assert "moved.csv line 14: 4 cells, the first line has 3" in refused(folder, capsys)


def test_file_in_another_encoding(folder, capsys):
    path = folder / "input" / "genres.csv"
    path.write_bytes(path.read_text(encoding="utf-8").encode("latin-1"))
    assert "genres.csv: not UTF-8" in refused(folder, capsys)


def test_files_saved_by_a_spreadsheet(folder):
    """A mark at the start, Windows line ends, accents in two parts, spaces too many."""
    change(folder, "genres.csv", 0, name="  Harbour ", birthplace="Port  Amber")
    for path in (folder / "input").iterdir():
        text = unicodedata.normalize("NFD", path.read_text(encoding="utf-8"))
        path.write_bytes(b"\xef\xbb\xbf" + text.replace("\n", "\r\n").encode())
    given, problems = read_world(folder / "input", folder / "reference")
    assert problems.errors == []
    assert given == read_world(EXAMPLE / "input", EXAMPLE / "reference")[0]


# --- the answer --------------------------------------------------------------------------

def test_everything_wrong_is_said_at_once_and_nothing_is_written(folder, capsys):
    change(folder, "links.csv", 0, to="nowhere")
    change(folder, "cities.csv", 0, genres="")
    change(folder, "records.csv", 0, why="")
    assert run("build", folder, "--output", folder / "site") == 1
    said = capsys.readouterr().err
    assert "links.csv line 2" in said and "cities.csv line 2" in said and "records.csv line 2" in said
    assert "Nothing was written" in said
    assert not (folder / "site").exists()


# --- the plan ----------------------------------------------------------------------------

@pytest.mark.parametrize("name, cells, said", [
    ("families.csv", {"text": "a" * 161}, "text has 161 characters, one plain sentence is enough"),
    ("genres.csv", {"text": "Too short to be warm."}, "text has 21 characters, the plan is 160 or more"),
    ("genres.csv", {"also": "tunnel music"}, '"tunnel music" also names "harbour": a search finds both'),
    ("genres.csv", {"evidence": ""}, "no evidence that the name is used"),
    ("genres.csv", {"discogs_styles": ""}, '"harbour" has no Discogs style, so no number of releases'),
    ("genres.csv", {"discogs_styles": "Deep Quay"}, 'the Discogs style "Deep Quay" also means "harbour"'),
    ("genres.csv", {"shop_styles": "tunnel"}, 'shop_styles.csv does not send "tunnel" to "harbour"'),
    ("links.csv", {"year": "1999"}, 'the link is of 1999, but "echolantern" appeared in 1979'),
    ("links.csv", {"evidence": ""}, "links.csv line 2: no evidence"),
    ("links.csv", {"reason": "Stranger, lighter, the bass leads"}, "links.csv line 3: same reason as line 2"),
    ("records.csv", {"video": ""}, 'fewer than 3 records of "harbour" have a video'),
    ("records.csv", {"video": "example0002"}, "records.csv line 3: same video as line 2"),
    ("records.csv", {"artist": "Falk Ember"}, 'Falk Ember is there 2 times in "harbour"'),
    ("cities.csv", {"genres": "harbour|deepquay|signal|velvet|frost|thaw"}, "6 genres for Port Amber, the plan is 1"),
    ("../reference/shop_styles.csv", {"name": "Deep-Quay"}, '"harbour" and "deepquay" are one name for the site'),
])
def test_a_plan_that_is_not_met_is_only_a_remark(folder, capsys, name, cells, said):
    change(folder, name, 0, **cells)
    assert run("check", folder) == 0
    assert said in capsys.readouterr().err
    assert run("check", folder, "--strict") == 1


@pytest.mark.parametrize("name, edit, said", [
    ("genres.csv", lambda all_: [{**row, "family": "harbour"} if row["slug"] == "lantern" else row for row in all_],
     '3 genres in family "lantern", the plan is 4 to 18'),
    ("moved.csv", lambda all_: [*all_, {**all_[0], "old_slug": "lamps"}], '"lamps" was never an address of the site'),
    ("moved.csv", lambda all_: [{**row, "colour": "red"} for row in all_], "moved.csv: column not used: colour"),
    ("records.csv", lambda all_: all_[1:], '3 records for "harbour", the plan is 4 to 6'),
    ("records.csv", lambda all_: [{**row, "artist": "Mira"} if i % 40 == 0 else row for i, row in enumerate(all_)],
     "Mira has 6 records on the map, the plan is 4 at most"),
    ("walks.csv", lambda all_: all_[1:], '4 stops in walk "walk-1", the plan is 5 to 7'),
    ("walks.csv", lambda all_: [row for row in all_ if row["walk_id"] != "walk-1"], "7 walks, the plan is 8"),
])
def test_numbers_of_the_plan(folder, capsys, name, edit, said):
    write(folder, name, edit(rows(folder, name)))
    assert run("check", folder) == 0
    assert said in capsys.readouterr().err


def test_a_family_less_and_a_genre_alone(folder):
    write(folder, "families.csv", rows(folder, "families.csv")[1:])
    write(folder, "links.csv", [line for line in rows(folder, "links.csv") if "thaw" not in (line["from"], line["to"])])
    _, problems = read_world(folder / "input", folder / "reference")
    assert "families.csv: 9 families, the plan is 10 to 14" in problems.remarks
    assert "links.csv: the genres form 2 groups without any link between them" in problems.remarks
