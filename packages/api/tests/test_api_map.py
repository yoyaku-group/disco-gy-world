"""The API started with the three files of the map."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

import pytest

PACKAGES = Path(__file__).resolve().parents[2]
BUILT = PACKAGES / "pipeline" / "tests" / "fixtures" / "world_map" / "expected"

# Run beside a copy of the API: it prints what each address answers.
ASK = """
import json, sys
from fastapi.testclient import TestClient
from packages.api.main import app

client = TestClient(app, follow_redirects=False)
answers = {}
for address in json.loads(sys.argv[1]):
    r = client.get(address)
    kind = r.headers.get("content-type", "")
    body = r.json() if kind.startswith("application/json") else None
    answers[address] = [r.status_code, body, r.headers.get("location")]
print(json.dumps(answers))
"""
# A label of a record of Deep Quay: without a corpus, the release routes answer from
# the records of the map.
LABEL = quote(next(r["label"] for r in json.loads((BUILT / "genres.json").read_text(encoding="utf-8"))
                   ["genres"]["deepquay"]["records"] if "/" not in r["label"]))
ADDRESSES = [
    "/api/health", "/api/genres", "/api/genres/deepquay", "/api/genres/euro-deepquay",
    "/api/genres/nowhere", "/api/search?q=deep+quay", "/api/search?q=harbor",
    "/api/search/unified?q=deep+quay", "/api/stats", "/api/cities", "/api/cities?genre=deepquay",
    "/api/cities?genre=euro-deepquay", "/api/cities/portamber", "/api/cities/portamber/artists",
    "/api/cities/portamber/labels", f"/api/labels/{LABEL}/genres", "/genre/euro-deepquay",
    "/genre/deepquay", "/genres", "/api/crate-neighbors/1",
]


def read(name: str) -> dict:
    return json.loads((BUILT / name).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def answers(tmp_path_factory):
    root = tmp_path_factory.mktemp("second-map")
    shutil.copytree(
        PACKAGES / "api", root / "packages" / "api",
        ignore=shutil.ignore_patterns("__pycache__", "tests", "data", "*.db"))
    shutil.copy(PACKAGES / "__init__.py", root / "packages")
    data = root / "packages" / "web" / "public" / "data"
    data.mkdir(parents=True)
    for name in ("map.json", "genres.json", "cities.json"):
        shutil.copy(BUILT / name, data)
    # The build writes the shop's styles with the map; the releases are not part of it.
    shutil.copy(BUILT / "style_map.json", root / "packages" / "api" / "shop")
    environment = {
        k: v for k, v in os.environ.items()
        if not k.startswith(("DISCO", "WORLD", "SHOP", "PULSE"))
    } | {"PYTHONPATH": str(root), "DISCOGS_SIGN_IN": "off"}
    run = subprocess.run(
        [sys.executable, "-c", ASK, json.dumps(ADDRESSES)], cwd=root, env=environment,
        capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stderr[-2000:]
    return json.loads(run.stdout.splitlines()[-1])


def body(answers, address):
    status, data, _ = answers[address]
    assert status == 200, (address, status, data)
    return data


def test_genres(answers):
    drawn, told = read("map.json"), read("genres.json")["genres"]
    assert body(answers, "/api/health")["genres"] == len(drawn["genres"])
    listed = body(answers, "/api/genres")
    assert listed["meta"]["genreCount"] == len(drawn["genres"])
    assert [g["slug"] for g in listed["genres"]] == [g["slug"] for g in drawn["genres"]]
    one = body(answers, "/api/genres/deepquay")
    assert (one["name"], one["scene"]) == ("Deep Quay", "Harbour")
    assert one["description"] == told["deepquay"]["text"] and one["tracks"] == told["deepquay"]["records"]
    for key in ("color", "x", "y", "z", "size", "year", "aka", "period", "birthplace"):
        assert key in one, key
    assert answers["/api/genres/nowhere"][0] == 404


def test_old_addresses(answers):
    assert body(answers, "/api/genres/euro-deepquay") == body(answers, "/api/genres/deepquay")
    status, _, location = answers["/genre/euro-deepquay"]
    assert (status, location) == (301, "/genre/deepquay")
    assert answers["/genre/deepquay"][0] == answers["/genres"][0] == 200
    now, before = body(answers, "/api/cities?genre=deepquay"), body(answers, "/api/cities?genre=euro-deepquay")
    assert now["count"] > 0 and before == now


def test_searches_and_counts(answers):
    assert body(answers, "/api/search?q=deep+quay")["genres"][0]["slug"] == "deepquay"
    assert "harbour" in [g["slug"] for g in body(answers, "/api/search?q=harbor")["genres"]], "other names"
    found = body(answers, "/api/search/unified?q=deep+quay")["genres"][0]
    assert (found["slug"], found["scene"]) == ("deepquay", "Harbour") and found["color"].startswith("hsl(")
    assert body(answers, "/api/stats")["sceneCount"] == len(read("map.json")["families"])


def test_cities(answers):
    cities = read("cities.json")["cities"]
    listed = body(answers, "/api/cities")
    assert listed["count"] == len(cities) and listed["cities"] == cities
    assert body(answers, "/api/cities/portamber")["name"] == "Port Amber"
    for kind in ("artists", "labels"):
        assert body(answers, f"/api/cities/portamber/{kind}")["total"] == 0


def test_releases_are_placed_on_this_map(answers):
    found = body(answers, f"/api/labels/{LABEL}/genres")["genres"]
    assert {"name": "Deep Quay", "slug": "deepquay"} in found


def test_neighbours_stay_switched_off(answers):
    assert answers["/api/crate-neighbors/1"][0] == 404
