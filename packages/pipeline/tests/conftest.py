"""Stand-ins for the files the pipeline derives from a Discogs dump.

`data/processed/` is several gigabytes and not in the repository, so the tests
that read it get small files with the same shape, in a temporary folder.
"""
import json
import sys
from collections import Counter
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture(scope="module")
def discogs_stats(tmp_path_factory):
    """stats.json with the 100 most frequent styles, as ingest_releases.py writes it.

    The names are real: they come from style_cooccurrence.json, which is in the
    repository and was computed from the same dump.
    """
    import taxonomy_bridge

    counts = Counter()
    for pair, count in json.loads((ROOT / "data" / "style_cooccurrence.json").read_text()).items():
        for style in pair.split("|"):
            counts[style] += count
    path = tmp_path_factory.mktemp("processed") / "stats.json"
    path.write_text(json.dumps({"styles": dict(counts.most_common(100))}))

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(taxonomy_bridge, "STATS_PATH", path)
        yield path


@pytest.fixture()
def releases_jsonl(tmp_path, monkeypatch):
    """electronic_releases.jsonl with three releases."""
    import genre_population
    import style_cooccurrence

    path = tmp_path / "processed" / "electronic_releases.jsonl"
    path.parent.mkdir()
    releases = [
        {"id": "1", "styles": ["Ambient"]},
        {"id": "2", "styles": ["Ambient", "Techno"]},
        {"id": "3", "styles": ["Pop Rock"]},
    ]
    path.write_text("".join(json.dumps(r) + "\n" for r in releases))
    monkeypatch.setattr(genre_population, "JSONL_PATH", path)
    monkeypatch.setattr(style_cooccurrence, "DATA_DIR", tmp_path)
    return path
