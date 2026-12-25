"""The record shops of the Earth view: no telephone number, and the source is credited."""

import importlib.util
import json
import sys
import time
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from packages.api.main import app

PACKAGES = Path(__file__).resolve().parents[2]
DATA = PACKAGES / "web" / "public" / "data" / "record_shops.json"
CREDIT = {
    "attribution": "© OpenStreetMap contributors",
    "license_url": "https://opendatacommons.org/licenses/odbl/1-0/",
}


def test_published_file():
    data = json.loads(DATA.read_text(encoding="utf-8"))
    assert not [s["id"] for s in data["shops"] if "phone" in s]
    assert CREDIT.items() <= data["meta"].items()
    assert data["meta"]["total"] == len(data["shops"]) > 7000


def test_answer_of_the_api():
    answer = TestClient(app).get("/api/shops?limit=1000").json()
    assert CREDIT.items() <= answer["meta"].items()
    assert answer["shops"] and not [s for s in answer["shops"] if "phone" in s]


def test_next_extraction(tmp_path, monkeypatch):
    element = {"type": "node", "id": 1, "lat": 48.85, "lon": 2.35, "tags": {
        "name": "Invented Records", "shop": "music", "phone": "+00 0", "contact:phone": "+00 1",
        "website": "https://records.invalid/",
    }}
    answer = SimpleNamespace(
        status_code=200, raise_for_status=lambda: None, json=lambda: {"elements": [element]})
    # The script needs a library that the API does not install.
    monkeypatch.setitem(sys.modules, "requests", SimpleNamespace(post=lambda *a, **k: answer))
    monkeypatch.setattr(time, "sleep", lambda _seconds: None)
    spec = importlib.util.spec_from_file_location(
        "extract_record_shops", PACKAGES / "pipeline" / "extract_record_shops.py")
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    monkeypatch.setattr(script, "OUTPUT_PATH", tmp_path / "record_shops.json")
    script.main()
    data = json.loads((tmp_path / "record_shops.json").read_text(encoding="utf-8"))
    assert [s["name"] for s in data["shops"]] == ["Invented Records"]
    assert "phone" not in data["shops"][0]
    assert CREDIT.items() <= data["meta"].items()
