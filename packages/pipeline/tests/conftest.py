"""Stand-ins for the files the pipeline derives from a Discogs dump.

`data/processed/` is several gigabytes and not in the repository, so the tests
that read it get small files with the same shape, in a temporary folder.
"""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))


@pytest.fixture()
def releases_jsonl(tmp_path, monkeypatch):
    """electronic_releases.jsonl with three releases."""
    import style_cooccurrence

    path = tmp_path / "processed" / "electronic_releases.jsonl"
    path.parent.mkdir()
    releases = [
        {"id": "1", "styles": ["Ambient"]},
        {"id": "2", "styles": ["Ambient", "Techno"]},
        {"id": "3", "styles": ["Pop Rock"]},
    ]
    path.write_text("".join(json.dumps(r) + "\n" for r in releases))
    monkeypatch.setattr(style_cooccurrence, "DATA_DIR", tmp_path)
    return path
