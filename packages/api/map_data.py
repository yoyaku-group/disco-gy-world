"""The map of genres: the files built by packages/pipeline/world_map.

    map.json + genres.json    the map
    cities.json               the cities of the Earth view, beside them

A name that leads nowhere stops the reading: better no start than half a map.

The plain pages take the facts of `genres`, their `records` and the `stops` of the
walks. The JSON routes answer `listed` and `records`.
"""

import json
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path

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
class Stop:
    """A genre on one of the walks."""
    walk: str          # the title of the walk
    number: int        # 1 for the first stop
    of: int            # how many stops it has
    note: str
    before: Genre | None
    after: Genre | None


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
    stops: dict        # slug -> [Stop], when a walk goes there
    meta: dict
    cities: dict       # cities.json as published, {} without the file

    def now(self, slug: str) -> str:
        """The slug of today for one that may be of an earlier map."""
        return slug if slug in self.genres else self.moved.get(slug, slug)


def data_folder() -> Path:
    """Where the map lies."""
    return next((folder for folder in _FOLDERS if (folder / "map.json").exists()), _FOLDERS[1])


@lru_cache(maxsize=1)
def french() -> dict:
    """{English text of the map: the same in French}. Empty beside a map that has none."""
    files = (data_folder() / f"fr-{name}.json" for name in ("map", "genres"))
    return {k: v for file in files if file.exists() for k, v in json.loads(file.read_text(encoding="utf-8")).items()}


@lru_cache(maxsize=1)
def current() -> GenreMap:
    """The map of this process, read once."""
    return read_map(data_folder())


def read_map(folder: Path) -> GenreMap:
    """The map whose files are in `folder`."""
    more = _read(folder / "genres.json")
    world = _version_2(_read(folder / "map.json"), more["genres"], more["walks"])
    cities = folder / "cities.json"
    return replace(world, cities=_read(cities)) if cities.exists() else world


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _version_2(drawn: dict, told: dict, walks: list) -> GenreMap:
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
        # What the JSON routes answer about a genre.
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
        listed=listed, records={slug: told[slug]["records"] for slug in genres},
        stops=_stops(genres, walks), meta=meta,
    )


def _stops(genres: dict, walks: list) -> dict:
    """Where the walks go, seen from each genre."""
    found: dict = {}
    for walk in walks:
        way = [genres[stop["genre"]] for stop in walk["stops"]]
        for i, stop in enumerate(walk["stops"]):
            found.setdefault(stop["genre"], []).append(Stop(
                walk["title"], i + 1, len(way), stop["note"],
                way[i - 1] if i else None, way[i + 1] if i + 1 < len(way) else None))
    return found


def _why(genre: Genre, step: dict) -> str:
    """A reason speaks of the newer genre: of an older one, it tells what that one led to."""
    reason = step.get("reason") or ""
    return f"Led to {genre.name}: {reason}" if reason and step["kind"] == "before" else reason


def _other_names(name: str, others: list) -> tuple:
    """Some genres repeat their own name among the others."""
    return tuple(n.strip() for n in others if n.strip() and n.strip().casefold() != name.casefold())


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
