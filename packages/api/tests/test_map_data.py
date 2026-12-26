"""Reading the map."""

from pathlib import Path

import pytest

from packages.api.map_data import read_map
from packages.api.tests import small_map

DATA = Path(__file__).resolve().parent.parent.parent / "web" / "public" / "data"


def read(files, folder):
    folder.mkdir(exist_ok=True)
    return read_map(small_map.write(files, folder))


def test_the_files_of_the_map(tmp_path):
    world = read(small_map.version_2(), tmp_path)
    assert list(world.genres) == ["tintechno", "harbourhouse", "kettle%2f&dub"]
    assert [(f.name, [g.slug for g in f.genres]) for f in world.families] == [
        ("House", ["harbourhouse"]), ("Techno", ["tintechno", "kettle%2f&dub"])]
    assert world.links == [("harbourhouse", "tintechno"), ("tintechno", "kettle%2f&dub")]
    assert world.date == "2026-03-15"


def test_what_a_genre_says(tmp_path, caplog):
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


def test_where_the_walks_stop(tmp_path):
    files = small_map.version_2()
    files["genres.json"]["walks"] = [small_map.WALK]
    stops = read(files, tmp_path).stops
    assert {slug: [(s.walk, s.number, s.of, s.note, s.before and s.before.name, s.after and s.after.name)
                   for s in found] for slug, found in stops.items()} == {
        "harbourhouse": [("From Harbour to Shed", 1, 3, "Boats first.", None, "Tin Techno")],
        "tintechno": [("From Harbour to Shed", 2, 3, "Then the shed.", "Harbour House", "Kettle/Dub")],
        "kettle%2f&dub": [("From Harbour to Shed", 3, 3, "Tea at the end.", "Tin Techno", None)],
    }


@pytest.mark.parametrize("damage", [
    lambda f: f.pop("genres.json"),
    lambda f: f["map.json"]["meta"].update(version=3),
    lambda f: f["map.json"]["genres"][0].update(family="nowhere"),
    lambda f: f["map.json"]["links"].append({"from": "tintechno", "to": "nowhere", "year": 1999}),
    lambda f: f["map.json"]["moved"].update(old="nowhere"),
    lambda f: f["genres.json"]["genres"].pop("tintechno"),
    lambda f: f["genres.json"]["genres"]["tintechno"]["next"][0].update(to="nowhere"),
    lambda f: f["genres.json"].update(walks=[{**small_map.WALK, "stops": [{"genre": "nowhere", "note": ""}]}]),
])
def test_half_a_map_is_refused(tmp_path, damage):
    files = small_map.version_2()
    damage(files)
    with pytest.raises((KeyError, ValueError, OSError)):
        read(files, tmp_path)


def test_a_colour_is_only_a_colour(tmp_path):
    files = small_map.version_2()
    files["map.json"]["families"][0]["hue"] = "red;background:url(//other.example)"
    with pytest.raises((TypeError, ValueError)):
        read(files, tmp_path)


def test_the_map_of_the_site():
    world = read_map(DATA)
    assert world.genres and world.date
    assert sum(len(f.genres) for f in world.families) == len(world.genres)
    assert not world.moved.keys() & world.genres.keys()
    for genre in world.genres.values():
        assert genre.name and genre.family
        assert genre.period and genre.text
        assert genre not in [near for near, _ in world.near[genre.slug]]
