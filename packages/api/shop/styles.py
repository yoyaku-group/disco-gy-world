"""From the shop's music styles to the genres of the map (style_map.json, see README.md)."""

import json
from pathlib import Path

from .text import compact

MAP_FILE = Path(__file__).resolve().parent / "style_map.json"
MOST = 3


class StyleMap:
    def __init__(self, styles: list):
        self._styles = {}
        # The shop has "bossa-nova" and "bossanova": the more used one gives the number.
        for style in sorted(styles, key=lambda s: s["records"]):
            for name in (style["slug"], style["name"]):
                self._styles[compact(name)] = style

    def genres_of(self, names: list) -> list:
        """0 to 3 genre slugs for a record, whatever the order of its styles.

        The style with the fewest records in the shop speaks first: it says more
        about a record than a common one. The genres of a style stay together:
        without room for all of them, none is given. Wide styles count only when no
        exact one is there.
        """
        found = {s["slug"]: s for s in (self._styles.get(compact(name)) for name in names) if s}
        exact = [s for s in found.values() if s["use"] == "exact"]
        chosen = exact or [s for s in found.values() if s["use"] == "wide"]
        # Same number: the longer name, which is the narrower kind ("Acid House", "Acid").
        # The slug comes last, only to give the same answer every time.
        chosen.sort(key=lambda s: (s["records"], -len(s["name"]), s["slug"]))
        genres: list = []
        for style in chosen:
            more = [g for g in style["genres"] if g not in genres]
            if len(genres) + len(more) <= MOST:
                genres += more
        return genres


with open(MAP_FILE, encoding="utf-8") as _file:
    genres_of = StyleMap(json.load(_file)["styles"]).genres_of
