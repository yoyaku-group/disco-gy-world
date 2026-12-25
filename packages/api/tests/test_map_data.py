"""Reading the map: world.json and the two files of version 2 give the same thing."""

from dataclasses import replace
from pathlib import Path

import pytest

from packages.api.map_data import read_map
from packages.api.tests import small_map

DATA = Path(__file__).resolve().parent.parent.parent / "web" / "public" / "data"


def read(files, folder):
    folder.mkdir(exist_ok=True)
    return read_map(small_map.write(files, folder))


def test_the_same_map_from_both_formats(tmp_path):
    before, after = read(small_map.before(), tmp_path / "1"), read(small_map.version_2(), tmp_path / "2")
    assert list(before.genres) == list(after.genres) == ["tintechno", "harbourhouse", "kettle%2f&dub"]
    for slug, genre in before.genres.items():
        # What only version 2 tells. Its colours come from the families.
        assert replace(after.genres[slug], birthplace="", also=(), text="", colour=genre.colour) == genre
        # It may add a hill nearby, without a link.
        assert set() != {g.name for g, _ in before.near[slug]} <= {g.name for g, _ in after.near[slug]}
    for world in (before, after):
        assert [(f.name, [g.slug for g in f.genres]) for f in world.families] == [
            ("House", ["harbourhouse"]), ("Techno", ["tintechno", "kettle%2f&dub"])]
        assert world.date == "2026-03-15"
    assert before.links == after.links


def test_what_only_version_2_knows(tmp_path, caplog):
    world = read(small_map.version_2(), tmp_path)
    assert [g.birthplace for g in world.genres.values()] == ["", "Port Lune", ""]
    assert world.genres["harbourhouse"].colour == "hsl(28, 30%, 45%)"
    assert world.genres["harbourhouse"].also == ("Dock House", "D/H")
    assert world.genres["harbourhouse"].text == "Slow drums by the water.\n\nLater a little faster."
    assert world.families[0].text == "Four beats and a voice."
    assert world.moved == {"dockhouse": "harbourhouse", "old%2ftin": "tintechno"}
    assert not caplog.records


def test_a_reason_is_true_in_both_directions(tmp_path):
    """It speaks of the newer genre: next to the older one, it says what that one led to."""
    near = read(small_map.version_2(), tmp_path).near
    assert {here: [(there.slug, why) for there, why in steps] for here, steps in near.items()} == {
        "harbourhouse": [("tintechno", "Harder, without the voice"), ("kettle%2f&dub", "")],
        "tintechno": [("kettle%2f&dub", "Slower & warmer"),
                      ("harbourhouse", "Led to Tin Techno: Harder, without the voice")],
        "kettle%2f&dub": [("tintechno", "")],
    }


def test_words_of_the_map_before_are_not_repeated(tmp_path, caplog):
    """Its descriptions, nicknames and jokes about dates are those of the guide it came from."""
    files = small_map.before(period="who knows, probably the 40s")
    files["world.json"]["genres"][1]["emerged"] = "1999"
    world = read(files, tmp_path)
    assert {(g.text, g.also) for g in world.genres.values()} == {("", ())}
    assert [g.period for g in world.genres.values()] == ["", "1999", "late 1990s"]
    assert "map.json" in caplog.text


def test_version_2_is_used_as_soon_as_it_is_there(tmp_path):
    assert not read(small_map.before(), tmp_path).moved
    assert read(small_map.version_2(), tmp_path).moved


@pytest.mark.parametrize("damage", [
    lambda f: f.pop("genres.json"),
    lambda f: f["map.json"]["meta"].update(version=3),
    lambda f: f["map.json"]["genres"][0].update(family="nowhere"),
    lambda f: f["map.json"]["links"].append({"from": "tintechno", "to": "nowhere", "year": 1999}),
    lambda f: f["map.json"]["moved"].update(old="nowhere"),
    lambda f: f["genres.json"]["genres"].pop("tintechno"),
    lambda f: f["genres.json"]["genres"]["tintechno"]["next"][0].update(to="nowhere"),
])
def test_half_a_map_is_refused(tmp_path, damage):
    files = small_map.version_2()
    damage(files)
    with pytest.raises((KeyError, ValueError, OSError)):
        read(files, tmp_path)


def test_a_colour_is_only_a_colour(tmp_path):
    files = small_map.before()
    files["world.json"]["genres"][0]["color"] = "red;background:url(//other.example)"
    with pytest.raises(ValueError, match="not a colour"):
        read(files, tmp_path)


def test_the_map_of_the_site():
    world = read_map(DATA)
    assert world.genres and world.date
    assert sum(len(f.genres) for f in world.families) == len(world.genres)
    assert not world.moved.keys() & world.genres.keys()
    for genre in world.genres.values():
        assert genre.name and genre.family
        assert (genre.period and genre.text) or not (DATA / "map.json").exists()
        assert genre not in [near for near, _ in world.near[genre.slug]]
