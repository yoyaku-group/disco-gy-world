"""The places that visitors know. A change in the CSV files must not move them.

The build of the site writes the place of each genre in reference/places.json. The next
build keeps them, and only looks for ground for the genres that are new:

    1. A genre that is in the file, in the same family, stays where it is.
    2. A new genre, or one that changes family, goes beside the hills of its family, near
       the genres it is linked with. The hills around it make room, as little as possible.
    3. When a genre that left had held a family together, the part that is cut off moves
       back to the rest of the family.

When this cannot give a map that obeys every rule, the build is refused: drawing the whole
map again is for a person to decide (--new-places).
"""

import json
from pathlib import Path

from .geometry import cells, distance, pieces
from .layout import BORDER, NEAR, REACH, CannotPlace, faults, push_apart, room

STORE = "places.json"
TRIED = 8           # spots tried to the end for one new genre
ROUNDS = 600        # to make room around it
NOTICED = 6.0       # a hill that moved further than this is no longer where it was


def read_places(store: Path) -> dict:
    """{slug: (family, x, z)}, empty before the first build of the site."""
    if not store.exists():
        return {}
    try:
        places = json.loads(store.read_text(encoding="utf-8"))["places"]
        return {slug: (there["family"], there["x"], there["z"]) for slug, there in places.items()}
    except (ValueError, KeyError, TypeError):
        raise CannotPlace(f"{store.name} cannot be read. Take the last good one back from git") from None


def places_file(drawn: dict) -> dict:
    return {
        "note": "Written by packages/pipeline/world_map with the files of the site, never by hand. "
                "It keeps each genre where visitors know it.",
        "places": {genre["slug"]: {"family": genre["family"], "x": genre["x"], "z": genre["z"]}
                   for genre in sorted(drawn["genres"], key=lambda genre: genre["slug"])},
    }


def moves(known: dict, drawn: dict) -> list:
    """(distance, slug) of the known genres that are not where they were, the furthest first."""
    found = [(distance(known[genre["slug"]][1:], (genre["x"], genre["z"])), genre["slug"])
             for genre in drawn["genres"] if genre["slug"] in known]
    return sorted((move for move in found if move[0] > 0), key=lambda move: (-move[0], move[1]))


def keep(known: list, family_of: list, links: list, sizes: list) -> list:
    """Position (x, z) of each genre. known: the place it has, or None for a new one."""
    at = list(known)
    lost = {family_of[i] for i in range(len(at))} - {family_of[i] for i, spot in enumerate(at) if spot}
    if lost:
        raise CannotPlace(f"family {min(lost) + 1} has no hill on the map yet. {REDRAW}")
    for _ in range(3):
        for new in [i for i, spot in enumerate(at) if spot is None]:
            at = _seat(new, at, family_of, links, sizes)
        problems = faults(at, family_of)
        if not problems:
            return at
        cut_off = _cut_off(at, family_of)
        if not cut_off:
            break
        at = [None if i in cut_off else spot for i, spot in enumerate(at)]
    raise CannotPlace(f"the genres cannot stay where visitors know them: {problems[0]}. {REDRAW}")


REDRAW = "To draw the whole map again, and move everything: --new-places"


def _cut_off(at: list, family_of: list) -> set:
    """The genres that are not on the largest piece of their family."""
    borders = [cell.borders for cell in cells(at, REACH)]
    found = set()
    for family in range(max(family_of) + 1):
        parts = pieces([i for i, f in enumerate(family_of) if f == family], borders, BORDER)
        largest = max(parts, key=len)
        found.update(i for part in parts if part is not largest for i in part)
    return found


def _seat(new: int, at: list, family_of: list, links: list, sizes: list) -> list:
    """Give ground to one genre, among those that already have some."""
    here = [i for i, spot in enumerate(at) if spot] + [new]     # the new one is the last
    points = [at[i] for i in here[:-1]]
    families, hills = [family_of[i] for i in here], [sizes[i] for i in here]
    friends = [here.index(b if a == new else a) for a, b in links
               if new in (a, b) and at[b if a == new else a]]
    # Two hills that stand closer than the ideal may stay so.
    least = [[room(families, hills, i, j) for j in range(len(here))] for i in range(len(here))]
    for i, a in enumerate(points):
        for j, b in enumerate(points):
            least[i][j] = max(NEAR, min(least[i][j], distance(a, b)))

    def pull(spot: tuple) -> float:
        return sum(distance(spot, points[i]) for i in friends) / max(1, len(friends))

    spots = {(round(x, 2), round(z, 2)) for i, cell in enumerate(cells(points, REACH))
             if families[i] == family_of[new] for x, z in cell.outline}

    def first_look(spot: tuple) -> tuple:
        lacks = sum(max(0.0, least[-1][i] - distance(spot, point)) for i, point in enumerate(points))
        return round(pull(spot) + 2 * lacks, 6), spot

    tries = []
    for spot in sorted(spots, key=first_look)[:TRIED]:
        moved = [list(point) for point in (*points, spot)]
        for _ in range(ROUNDS):
            if push_apart(moved, least) < 0.02:
                break
        placed = [(round(x, 1) + 0.0, round(z, 1) + 0.0) for x, z in moved]
        shift = sum(distance(a, b) for a, b in zip(points, placed))
        tries.append((len(faults(placed, families)), round(pull(placed[-1]) + shift, 6), placed))
    best = list(at)
    for i, spot in zip(here, min(tries)[2]):
        best[i] = spot
    return best
