"""Tests for generate_release_particles — position generation, style mapping."""
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import generate_release_particles as mod


def test_style_mapping_keys_are_lowercase():
    """All STYLE_MAPPING keys should be lowercase."""
    for key in mod.STYLE_MAPPING:
        assert key == key.lower(), f"Key '{key}' is not lowercase"


def test_style_mapping_values_are_lowercase():
    for value in mod.STYLE_MAPPING.values():
        assert value == value.lower(), f"Value '{value}' is not lowercase"


def test_style_mapping_covers_major_genres():
    major = ["house", "techno", "trance", "ambient", "drum n bass", "dubstep"]
    for genre in major:
        assert genre in mod.STYLE_MAPPING, f"Missing major genre: {genre}"


def test_get_position_for_styles_known():
    random.seed(42)
    pos = mod.get_position_for_styles(["House"])
    assert "x" in pos
    assert "z" in pos
    assert "color" in pos


def test_get_position_for_styles_unknown():
    random.seed(42)
    pos = mod.get_position_for_styles(["Polka", "Yodeling"])
    assert "x" in pos
    assert "z" in pos
    # Default position for unknown styles
    assert -35 <= pos["x"] <= 35
    assert -35 <= pos["z"] <= 35


def test_get_position_for_styles_empty():
    random.seed(42)
    pos = mod.get_position_for_styles([])
    assert "x" in pos
    assert "z" in pos


def test_get_position_for_styles_multiple():
    random.seed(42)
    pos = mod.get_position_for_styles(["House", "Techno"])
    assert "x" in pos
    assert "z" in pos


def test_genre_positions_loaded():
    assert len(mod.genre_positions) > 50, "Should have many genre positions from world.json"


def test_max_particles_constant():
    assert mod.MAX_PARTICLES == 50000


def test_generate_keeps_playable_vinyl_only(tmp_path):
    def release(rid, fmt, videos):
        return {
            "id": rid, "title": f"Title {rid}", "year": "1994", "styles": ["House"],
            "artists": [{"name": "A"}], "labels": [{"name": "L"}],
            "formats": [{"name": fmt, "descriptions": []}], "videos": videos,
        }

    video = [{"url": "https://www.youtube.com/watch?v=x"}]
    source, output = tmp_path / "releases.jsonl", tmp_path / "particles.json"
    source.write_text("\n".join(json.dumps(r) for r in [
        release("1", "Vinyl", video), release("2", "CD", video), release("3", "Vinyl", []),
    ]))

    mod.generate(source, output)

    result = json.loads(output.read_text())
    assert result["meta"]["count"] == 1
    particle = result["particles"][0]
    assert (particle["id"], particle["year"]) == ("1", 1994)
    assert particle["yt"] == video[0]["url"]
