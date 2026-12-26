"""An invented map of three genres.

`version_2()` gives its files as {name: content}. Named values replace those of
Tin Techno: `version_2(text="")`.
"""

import json
from pathlib import Path

_FAMILIES = {"House": (28, "Four beats and a voice."), "Techno": (205, "Machines first.")}
_LINKS = [("harbourhouse", "tintechno", 1991), ("tintechno", "kettle%2f&dub", 1998)]
# For a test that wants them: the map has neither a walk nor a chosen record.
WALK = {"id": "harbour", "title": "From Harbour to Shed", "text": "Three stops by the water.", "stops": [
    {"genre": "harbourhouse", "note": "Boats first."},
    {"genre": "tintechno", "note": "Then the shed."},
    {"genre": "kettle%2f&dub", "note": "Tea at the end."},
]}
RECORD = {"artist": "The Shed", "title": "Rivet & Bolt", "label": "Tin Can", "year": 1991, "discogsId": 1,
          "video": None, "why": "Hammers in four parts"}


def _genres(changed: dict) -> list:
    return [
        {"slug": "tintechno", "name": "Tin Techno", "family": "Techno", "year": 1991,
         "period": "early 1990s", "also": [], "text": "Machines in a shed.", "x": 4.0, "z": 9.5,
         **changed},
        {"slug": "harbourhouse", "name": "Harbour House", "family": "House", "year": 1986,
         "period": "mid 1980s", "also": ["Dock House", "D/H"],
         "text": "Slow drums by the water.\n\nLater a little faster.", "x": -3.0, "z": 2.0},
        # An awkward slug, like some of the first map.
        {"slug": "kettle%2f&dub", "name": "Kettle/Dub", "family": "Techno", "year": 1998,
         "period": "late 1990s", "also": ["Kettle Step"], "text": "Echo and steam.", "x": 11.0, "z": 1.0},
    ]


def version_2(**changed) -> dict:
    genres = _genres(changed)
    names = sorted({g["family"] for g in genres})
    more = {
        "tintechno": {"birthplace": "", "next": [
            {"to": "kettle%2f&dub", "kind": "after", "year": 1998, "reason": "Slower & warmer"},
            {"to": "harbourhouse", "kind": "before", "year": 1986, "reason": "Harder, without the voice"},
        ]},
        "harbourhouse": {"birthplace": "Port Lune", "next": [
            {"to": "tintechno", "kind": "after", "year": 1991, "reason": "Harder, without the voice"},
            {"to": "kettle%2f&dub", "kind": "near", "reason": None},
        ]},
        "kettle%2f&dub": {"birthplace": None, "next": []},
    }
    return {
        "map.json": {
            "meta": {"version": 2, "generatedAt": "2026-03-15", "genres": 3, "links": 2, "records": 0},
            "families": [
                {"id": f"family-{n}", "name": name, "hue": _FAMILIES.get(name, (0, ""))[0],
                 "text": _FAMILIES.get(name, (0, ""))[1], "x": 1.0, "z": 1.0}
                for n, name in enumerate(names)
            ],
            "genres": [
                {"slug": g["slug"], "name": g["name"], "family": f"family-{names.index(g['family'])}",
                 "year": g["year"], "period": g["period"], "x": g["x"], "z": g["z"], "size": 3,
                 "releases": 10}
                for g in genres
            ],
            "links": [{"from": a, "to": b, "year": y} for a, b, y in _LINKS],
            "moved": {"dockhouse": "harbourhouse", "old%2ftin": "tintechno"},
        },
        "genres.json": {
            "genres": {
                g["slug"]: {"also": g["also"], "text": g["text"], "records": [], **more[g["slug"]]}
                for g in genres
            },
            "walks": [],
        },
    }


def write(files: dict, folder: Path) -> Path:
    for name, content in files.items():
        (folder / name).write_text(json.dumps(content), encoding="utf-8")
    return folder
