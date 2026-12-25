"""The map of genres: one object, whichever files it was read from.

    map.json + genres.json    version 2, built by packages/pipeline/world_map
    world.json                the map before it: its genres and links, not its texts
    cities.json               beside either of them, in the same version

Version 2 is used as soon as its files are there. A name that leads nowhere
stops the reading: better no start than half a map.

The plain pages take the facts of `genres`. The JSON routes answer `listed` and
`records`: with world.json, what that file holds, as it did before.
"""

import json
import logging
import re
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path

logger = logging.getLogger(__name__)

_API = Path(__file__).resolve().parent
_FOLDERS = (_API / "data", _API.parent / "web" / "public" / "data", _API.parent.parent / "data")


@dataclass(frozen=True)
class Genre:
    slug: str
    name: str
    family: str        # the region of the map it belongs to
    year: int
    period: str        # in words: "mid 1980s", "" when not known
    birthplace: str    # "" when not known
    also: tuple        # its other names
    text: str
    colour: str        # for CSS and for Pillow
    x: float
    z: float


@dataclass(frozen=True)
class Family:
    name: str
    text: str
    genres: list       # oldest first


@dataclass(frozen=True)
class GenreMap:
    genres: dict       # slug -> Genre
    families: list     # in the order to show them
    links: list        # (slug, slug)
    near: dict         # slug -> [(Genre, what to say of it on the page of `slug`, or "")]
    moved: dict        # slug of an earlier map -> slug
    date: str          # last change: "2026-12-25"
    listed: dict       # slug -> what the API says of the genre
    records: dict      # slug -> the records chosen for it
    meta: dict
    cities: dict       # cities.json as published, {} without the file

    def now(self, slug: str) -> str:
        """The slug of today for one that may be of an earlier map."""
        return slug if slug in self.genres else self.moved.get(slug, slug)


def data_folder() -> Path:
    """Where the map lies: version 2 first, wherever it is."""
    for name in ("map.json", "world.json"):
        for folder in _FOLDERS:
            if (folder / name).exists():
                return folder
    return _FOLDERS[1]


@lru_cache(maxsize=1)
def current() -> GenreMap:
    """The map of this process, read once."""
    return read_map(data_folder())


def read_map(folder: Path) -> GenreMap:
    """The map whose files are in `folder`."""
    if (folder / "map.json").exists():
        world = _version_2(_read(folder / "map.json"), _read(folder / "genres.json")["genres"])
    else:
        logger.warning("map: no map.json in %s, world.json is read without its texts", folder)
        world = _before_version_2(_read(folder / "world.json"))
    cities = folder / "cities.json"
    return replace(world, cities=_read(cities)) if cities.exists() else world


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _version_2(drawn: dict, told: dict) -> GenreMap:
    if drawn["meta"]["version"] != 2:
        raise ValueError(f"map.json: version {drawn['meta']['version']} is not known here")
    families = {f["id"]: f for f in drawn["families"]}
    genres, listed = {}, {}
    for g in drawn["genres"]:
        family, more = families[g["family"]], told[g["slug"]]
        genres[g["slug"]] = Genre(
            slug=g["slug"], name=g["name"], family=family["name"], year=g["year"],
            period=g["period"], birthplace=more.get("birthplace") or "",
            also=_other_names(g["name"], more["also"]), text=more["text"],
            # The one of the lines drawn on its hill.
            colour=f"hsl({round(family['hue'])}, 30%, 45%)", x=g["x"], z=g["z"],
        )
        genre = genres[g["slug"]]
        # The names of world.json, so that those who ask read one shape.
        listed[genre.slug] = {
            "slug": genre.slug, "name": genre.name, "scene": genre.family, "color": genre.colour,
            "year": genre.year, "emerged": genre.period, "period": genre.period,
            "birthplace": genre.birthplace, "aka": ", ".join(genre.also), "description": genre.text,
            "x": genre.x, "y": 0, "z": genre.z, "size": g["size"], "release_count": g["releases"],
            "trackCount": len(more["records"]),
        }
    meta = {
        **drawn["meta"], "genreCount": len(genres), "linkCount": len(drawn["links"]),
        "trackCount": sum(g["trackCount"] for g in listed.values()),
    }
    return _map(
        genres, [(f["name"], f["text"]) for f in families.values()],
        [(k["from"], k["to"]) for k in drawn["links"]],
        {slug: {step["to"]: _why(genre, step) for step in told[slug]["next"]}
         for slug, genre in genres.items()},
        drawn["moved"], drawn["meta"]["generatedAt"],
        listed=listed, records={slug: told[slug]["records"] for slug in genres}, meta=meta,
    )


def _why(genre: Genre, step: dict) -> str:
    """A reason speaks of the newer genre: of an older one, it tells what that one led to."""
    reason = step.get("reason") or ""
    return f"Led to {genre.name}: {reason}" if reason and step["kind"] == "before" else reason


def _before_version_2(world: dict) -> GenreMap:
    """Facts only. The descriptions, the nicknames and the remarks about dates are
    the words of the author of the guide that file came from, not ours."""
    genres = {
        g["slug"]: Genre(
            slug=g["slug"], name=g["name"], family=g["scene"], year=g["year"],
            period=g["emerged"] if re.fullmatch(r"((early|mid|late) )?\d+s?", g["emerged"]) else "",
            birthplace="", also=(), text="", colour=_hex(g["color"]), x=g["x"], z=g["z"],
        ) for g in world["genres"]
    }
    return _map(
        genres, [(name, "") for name in sorted({g.family for g in genres.values()})],
        [(k["source"], k["target"]) for k in world["links"]], {}, {}, world["meta"]["generatedAt"],
        listed={g["slug"]: g for g in world["genres"]}, records=world.get("tracks", {}),
        meta=world["meta"],
    )


def _other_names(name: str, others: list) -> tuple:
    """Some genres repeat their own name among the others."""
    return tuple(n.strip() for n in others if n.strip() and n.strip().casefold() != name.casefold())


def _hex(colour: str) -> str:
    """It ends up in a style attribute: only a colour may."""
    if not re.fullmatch("#[0-9a-fA-F]{6}", colour):
        raise ValueError(f"{colour!r} is not a colour")
    return colour


def _map(genres: dict, families: list, links: list, reasons: dict, moved: dict, date: str,
         **answered) -> GenreMap:
    linked: dict = {slug: set() for slug in genres}
    for a, b in links:
        linked[a].add(b)
        linked[b].add(a)

    def near(slug: str) -> list:
        """First where it says why, then its other links by name."""
        why = reasons.get(slug, {})
        others = sorted(linked[slug] - {slug, *why}, key=lambda s: genres[s].name.casefold())
        return [(genres[s], why.get(s, "")) for s in (*why, *others)]

    by_year = sorted(genres.values(), key=lambda g: (g.year, g.name))
    return GenreMap(
        genres=genres,
        families=[Family(name, text, [g for g in by_year if g.family == name])
                  for name, text in families],
        links=links,
        near={slug: near(slug) for slug in genres},
        moved={old: genres[new].slug for old, new in moved.items()},
        date=date[:10],
        cities={},
        **answered,
    )
