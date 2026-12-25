"""Tests for genre_population — release counting per genre via taxonomy bridge."""
import sys
import json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from genre_population import (
    count_releases_per_genre,
    enrich_world_json,
    print_top_genres,
    JSONL_PATH,
    WORLD_JSON_PATH,
)


# --- count_releases_per_genre ---

def test_count_releases_maps_styles_to_genres(discogs_stats, releases_jsonl):
    counts = count_releases_per_genre()
    # Two of the three sample releases are Ambient. The one with two styles
    # counts once for each genre it maps to.
    assert counts["Ambient"] == 2
    assert counts["Detroit Techno"] == 1
    # The Pop Rock release maps to no genre.
    assert all(isinstance(genre, str) and count > 0 for genre, count in counts.items())


def test_count_releases_with_limit(discogs_stats, releases_jsonl):
    assert count_releases_per_genre(limit=1)["Ambient"] == 1


def test_count_releases_skips_unreadable_lines(discogs_stats, releases_jsonl):
    before = count_releases_per_genre()
    with open(releases_jsonl, "a") as f:
        f.write("{not json\n")
    assert count_releases_per_genre() == before


# --- enrich_world_json ---

def test_enrich_world_json_updates_counts(tmp_path):
    """Test enrichment with a synthetic world.json."""
    world = {
        "genres": [
            {"name": "Techno", "slug": "techno"},
            {"name": "House", "slug": "house"},
            {"name": "Ambient", "slug": "ambient"},
        ],
        "links": [],
    }
    world_path = tmp_path / "world.json"
    with open(world_path, "w") as f:
        json.dump(world, f)

    genre_counts = {"Techno": 5000, "House": 3000}

    # Temporarily patch the module's path
    import genre_population
    original_path = genre_population.WORLD_JSON_PATH
    genre_population.WORLD_JSON_PATH = world_path

    try:
        enrich_world_json(genre_counts)
        with open(world_path) as f:
            enriched = json.load(f)
        assert enriched["genres"][0]["release_count"] == 5000
        assert enriched["genres"][1]["release_count"] == 3000
        assert enriched["genres"][2]["release_count"] == 0
    finally:
        genre_population.WORLD_JSON_PATH = original_path


# --- print_top_genres ---

def test_print_top_genres_no_crash(capsys):
    """print_top_genres should not crash with valid or empty data."""
    print_top_genres({"Techno": 100, "House": 50}, n=5)
    captured = capsys.readouterr()
    assert "Techno" in captured.out


def test_print_top_genres_empty(capsys):
    print_top_genres({}, n=5)
    captured = capsys.readouterr()
    assert "Top" in captured.out


# --- Path constants ---

def test_jsonl_path_is_valid():
    """JSONL path should point to a reasonable location."""
    assert "electronic_releases.jsonl" in str(JSONL_PATH)


def test_world_json_path_is_valid():
    assert "world.json" in str(WORLD_JSON_PATH)
