"""From the shop's music styles to the genres of the map (style_map.json, see README.md)."""

import json
from functools import lru_cache
from math import log
from pathlib import Path

from .text import compact

MAP_FILE = Path(__file__).resolve().parent / "style_map.json"
MOST = 3    # genres of a record
SURE = 5    # up to this many genres, the rarest style says the most; beyond, it is the least sure


@lru_cache(maxsize=None)
def neighbours(a: str, b: str) -> bool:
    """The same genre, two of one region of the map, or two that a line joins."""
    from .. import map_data     # here: the tests of the map builder read this file alone

    world = map_data.current()
    return (a == b or world.genres[a].family == world.genres[b].family
            or (a, b) in world.links or (b, a) in world.links)


class StyleMap:
    def __init__(self, styles: list, near=lambda a, b: True):
        self._near = near
        self._all = 2 * max((s["records"] for s in styles), default=0) + 1
        self._styles = {}
        # The shop has "bossa-nova" and "bossanova": the more used one gives the number.
        for style in sorted(styles, key=lambda s: s["records"]):
            for name in (style["slug"], style["name"]):
                self._styles[compact(name)] = style

    def genres_of(self, names: list) -> list:
        """0 to 3 genre slugs for the styles of a record.

        The style with the fewest records in the shop speaks first, because it
        says more than a common one. With as many records, the longer name does:
        it is the narrower kind. The genres of one style stay together.
        """
        found = {s["slug"]: s for s in (self._styles.get(compact(name)) for name in names) if s}
        exact = [s for s in found.values() if s["use"] == "exact"]
        chosen = exact or [s for s in found.values() if s["use"] == "wide"]
        chosen.sort(key=lambda s: (s["records"], -len(s["name"]), s["slug"]))
        genres: list = []
        for said in self._weighed(chosen):
            more = [g for g in said if g not in genres]
            if len(genres) + len(more) <= MOST:
                genres += more
        return genres

    def _weighed(self, styles: list) -> list:
        """The genres each style gives on this record, the surest style first."""
        said = [(s, self._meant(s, [g for o in styles if o is not s for g in o["genres"]])) for s in styles]
        said = [(s, genres) for s, genres in said if genres] or [(s, s["genres"]) for s in styles]
        every = {g for _, genres in said for g in genres}
        if len(every) > SURE:
            said.sort(key=lambda one: -self._weight(*one, every))
        return [genres for _, genres in said]

    def _meant(self, style: dict, others: list) -> list:
        """A style that names several genres means those that have a neighbour on the record."""
        if len(style["genres"]) == 1 or not others:
            return style["genres"]
        return [g for g in style["genres"] if any(self._near(g, o) for o in others)]

    def _weight(self, style: dict, genres: list, every: set) -> float:
        """How rare the style is in the shop, times how many other genres of the record are near it."""
        company = sum(any(self._near(g, o) for g in genres) for o in every.difference(genres))
        return company * log(self._all / (style["records"] + 1))


with open(MAP_FILE, encoding="utf-8") as _file:
    genres_of = StyleMap(json.load(_file)["styles"], neighbours).genres_of
