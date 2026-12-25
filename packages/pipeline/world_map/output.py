"""The files of the site, from the checked map: map.json, genres.json, cities.json, style_map.json."""

from collections import Counter
from itertools import combinations

from .check import World
from .geometry import cells, distance
from .layout import REACH, place
from .places import keep

VERSION = 2
# Hills by rank, from the genre with the most releases to the one with the fewest: the
# largest tenth is of size 5, then size 4 down to three tenths, and so on.
RANKS = ((0.10, 5), (0.30, 4), (0.60, 3), (0.85, 2), (1.0, 1))
CLEAR = 20          # degrees between the hues of two families that touch
# The names of the families on the smallest phone, the whole map in view (DESIGN.md, section 6).
PHONE = (390, 664)  # pixels
LETTER, LINE = 8.4, 20      # a wide letter of a name in bold 14 px, and its line


def hill_sizes(world: World, counts: dict) -> dict:
    """1 to 5 for each genre. Without a number of releases, the number of links speaks."""
    degree = Counter(slug for link in world.links for slug in (link.start, link.end))
    sizes = {}
    counted = [(-counts["genres"][g.slug]["releases"], g.slug) for g in world.genres if g.styles]
    for rank, (_, slug) in enumerate(sorted(counted)):
        sizes[slug] = next(size for share, size in RANKS if (rank + 0.5) / len(counted) <= share)
    for genre in world.genres:
        if genre.slug not in sizes:
            links = degree[genre.slug]
            sizes[genre.slug] = 4 if links >= 7 else 3 if links >= 5 else 2 if links >= 3 else 1
    return sizes


def map_file(world: World, counts: dict, known: dict) -> dict:
    """What the first screen draws. This is where the genres get their place.

    known: the places that visitors know, see places.py. Empty: the whole map is drawn.
    The date is set when the file is written: it is the one of the last change.
    """
    sizes = hill_sizes(world, counts)
    rank = {family.id: i for i, family in enumerate(world.families)}
    # In the order of the alphabet, so that a corrected year moves nothing.
    genres = sorted(world.genres, key=lambda genre: genre.slug)
    index = {genre.slug: i for i, genre in enumerate(genres)}
    graph = ([rank[genre.family] for genre in genres],
             sorted((index[link.start], index[link.end]) for link in world.links),
             [sizes[genre.slug] for genre in genres])
    if known:
        there = [known.get(genre.slug, (None,)) for genre in genres]
        placed = keep([spot[1:] if spot[0] == genre.family else None for genre, spot in zip(genres, there)], *graph)
    else:
        placed = place(*graph)
    points = [placed[index[genre.slug]] for genre in world.genres]
    middles = _middles(points, [rank[genre.family] for genre in world.genres], [f.name for f in world.families])
    return {
        "meta": {"version": VERSION, "generatedAt": None, "genres": len(world.genres),
                 "links": len(world.links), "records": len(world.records)},
        "families": [{"id": f.id, "name": f.name, "hue": f.hue, "text": f.text, "x": x, "z": z}
                     for f, (x, z) in zip(world.families, middles)],
        "genres": [{"slug": g.slug, "name": g.name, "family": g.family, "year": g.year, "period": g.period,
                    "x": x, "z": z, "size": sizes[g.slug], "releases": counts["genres"][g.slug]["releases"]}
                   for g, (x, z) in zip(world.genres, points)],
        "links": [{"from": link.start, "to": link.end, "year": link.year} for link in world.links],
        "moved": dict(sorted(world.moved.items())),
        "start": _start(world),
    }


def _start(world: World) -> dict | None:
    """The first walk, for the button of the first screen, which does not wait for genres.json."""
    if not world.walks:
        return None
    first = world.walks[0]
    return {"walk": first.id, "stops": [slug for slug, _ in first.stops]}


def _middles(points: list, family_of: list, names: list) -> list:
    """Where to write the name of each family: near the middle of its ground, between its hills.

    That is a corner where three of its hills meet, or the middle of the border between two.
    Among them, the ones that keep the names from covering each other on a phone, then
    inside the screen, then nearest to the middle of the family. A family without such a
    spot: the middle itself, or the hill nearest to it when that is the ground of another family.
    """
    ground = cells(points, REACH)

    def nearest(spot: tuple) -> list:
        return sorted((distance(point, spot), i) for i, point in enumerate(points))[:3]

    choices = []
    for family in range(max(family_of) + 1):
        mine = [i for i, f in enumerate(family_of) if f == family]
        area = sum(ground[i].area for i in mine)
        middle = tuple(sum(points[i][axis] * ground[i].area for i in mine) / area for axis in (0, 1))
        spots = set()
        for corner in {corner: None for i in mine for corner in ground[i].outline}:
            hills = nearest(corner)
            if all(family_of[i] == family for _, i in hills) and hills[-1][0] - hills[0][0] < 0.01:
                spots.add(corner)
        spots.update(tuple((a + b) / 2 for a, b in zip(points[i], points[j]))
                     for i in mine for j in ground[i].borders if i < j and family_of[j] == family)
        spots = {spot for spot in spots if family_of[nearest(spot)[0][1]] == family}
        if not spots:
            if family_of[nearest(middle)[0][1]] != family:
                middle = points[min(mine, key=lambda i: (distance(points[i], middle), i))]
            spots = {middle}
        choices.append(sorted((round(distance(spot, middle), 6), round(spot[0], 1) + 0.0, round(spot[1], 1) + 0.0)
                              for spot in spots))

    view = _view(points)
    boxes = [_name_box(name, view) for name in names]

    def trouble(family: int, choice: tuple) -> tuple:
        """What is wrong with a spot, the worst first: names covered, name cut, way from the middle."""
        away, x, z = choice
        (wide, tall), (left, right) = boxes[family], view[1]
        covered = sum(max(0.0, (wide + boxes[g][0]) / 2 - abs(x - at[1])) * max(0.0, tall - abs(z - at[2]))
                      for g, at in enumerate(chosen) if g != family)
        cut = max(0.0, left - (x - wide / 2)) + max(0.0, x + wide / 2 - right)
        return round(covered, 6), round(cut, 6), away

    # Each family in turn takes its best spot, until none would change.
    chosen = [spots[0] for spots in choices]
    for _ in range(20):
        before = list(chosen)
        for family, spots in enumerate(choices):
            chosen[family] = min(spots, key=lambda choice: (trouble(family, choice), choice))
        if chosen == before:
            break
    return [(x, z) for _, x, z in chosen]


def _view(points: list) -> tuple:
    """The whole map on the smallest phone: units for one pixel, and where the screen begins and ends."""
    (left, right), (top, bottom) = ((min(p[axis] for p in points) - REACH / 2, max(p[axis] for p in points) + REACH / 2)
                                    for axis in (0, 1))
    unit = max((right - left) / PHONE[0], (bottom - top) / PHONE[1])
    middle, half = (left + right) / 2, unit * PHONE[0] / 2
    return unit, (middle - half, middle + half)


def _name_box(name: str, view: tuple) -> tuple:
    return len(name) * LETTER * view[0], LINE * view[0]


def covered(drawn: dict) -> list:
    """Families whose names cover each other on a phone, the whole map in view."""
    view = _view([(genre["x"], genre["z"]) for genre in drawn["genres"]])
    boxes = [(family, *_name_box(family["name"], view)) for family in drawn["families"]]
    return [(one["id"], two["id"]) for (one, wide, tall), (two, wider, _) in combinations(boxes, 2)
            if abs(one["x"] - two["x"]) < (wide + wider) / 2 and abs(one["z"] - two["z"]) < tall]


def alike(drawn: dict) -> list:
    """Families that touch on the map and have nearly the same colour."""
    hue = {family["id"]: family["hue"] for family in drawn["families"]}
    genres = drawn["genres"]
    ground = cells([(genre["x"], genre["z"]) for genre in genres], REACH)
    touching = {tuple(sorted((genre["family"], genres[j]["family"])))
                for genre, cell in zip(genres, ground) for j in cell.borders}
    return [(one, two) for one, two in sorted(touching)
            if one != two and min(abs(hue[one] - hue[two]), 360 - abs(hue[one] - hue[two])) < CLEAR]


def genres_file(world: World, drawn: dict) -> dict:
    """What a genre says when it is opened, and the walks."""
    onward = _directions(world, drawn)
    records = {genre.slug: [] for genre in world.genres}
    for r in world.records:
        records[r.genre].append({"artist": r.artist, "title": r.title, "label": r.label, "year": r.year,
                                 "discogsId": r.discogs_id, "video": r.video, "why": r.why})
    return {
        "genres": {g.slug: {"birthplace": g.birthplace, "also": list(g.also), "text": g.text,
                            "next": onward[g.slug], "records": records[g.slug]} for g in world.genres},
        "walks": [{"id": w.id, "title": w.title, "text": w.text,
                   "stops": [{"genre": slug, "note": note} for slug, note in w.stops]} for w in world.walks],
    }


def _directions(world: World, drawn: dict) -> dict:
    """"Where next?": three directions for each genre, never three of the same kind.

    Links come first, because they have a reason: one onward ("after"), one back
    ("before"), then the best that is left. What lacks is filled with the nearest hills
    ("near", without a reason). Among links of one kind the largest hill wins: more to
    hear and to buy. With the same size, the one that is closest in time.
    """
    born = {genre.slug: genre.year for genre in world.genres}
    size = {genre["slug"]: genre["size"] for genre in drawn["genres"]}
    at = {genre["slug"]: (genre["x"], genre["z"]) for genre in drawn["genres"]}
    steps = {slug: {"after": [], "before": []} for slug in at}
    for link in world.links:
        steps[link.start]["after"].append(
            {"to": link.end, "kind": "after", "year": link.year, "reason": link.reason})
        steps[link.end]["before"].append(
            {"to": link.start, "kind": "before", "year": born[link.start], "reason": link.reason})
    found = {}
    for slug, kinds in steps.items():
        def best_first(step: dict, here: str = slug) -> tuple:
            return -size[step["to"]], abs(step["year"] - born[here]), step["to"]

        ranked = [sorted(kind, key=best_first) for kind in kinds.values() if kind]
        chosen = [kind[0] for kind in ranked]
        others = sorted((step for kind in ranked for step in kind[1:]), key=best_first)
        # Two with a reason and of the same kind leave the third place to something else.
        chosen += others[:3 - len(chosen)] if len(ranked) == 2 else others[:1]
        linked = {step["to"] for kind in ranked for step in kind}
        hills = sorted((distance(at[slug], at[other]), other) for other in at
                       if other != slug and other not in linked)
        chosen += [{"to": other, "kind": "near", "reason": None} for _, other in hills[:3 - len(chosen)]]
        found[slug] = chosen
    return found


def cities_file(world: World) -> dict:
    """The cities, and the routes between them.

    A route is a link of the map between two genres that were born in two of these cities.
    Between the same two cities, only the first one in time is drawn.
    """
    born_in, routes = _born_in(world), {}
    for link in world.links:                    # they are in order of time
        start, end = born_in[link.start], born_in[link.end]
        if start and end and start != end:
            routes.setdefault((start, end), {"from": start, "to": end, "year": link.year,
                                             "genre": link.end, "reason": link.reason})
    return {
        "cities": [{"id": c.id, "name": c.name, "country": c.country, "lat": c.lat, "lng": c.lng,
                    "genres": list(c.genres), "period": c.period, "text": c.text} for c in world.cities],
        "routes": list(routes.values()),
    }


def _born_in(world: World) -> dict:
    """The city of cities.csv where each genre was born, or None."""
    home = {city.name.casefold(): city.id for city in world.cities}
    return {genre.slug: home.get(genre.birthplace.split(",")[0].strip().casefold()) for genre in world.genres}


def without_route(world: World) -> list:
    """(birthplace, number of genres) for what is written as a birthplace and is no city of cities.csv."""
    born_in = _born_in(world)
    places = Counter(genre.birthplace for genre in world.genres if genre.birthplace and not born_in[genre.slug])
    return sorted(places.items(), key=lambda place: (-place[1], place[0]))


def style_map_file(world: World) -> dict:
    """What packages/api/shop reads to give the shop's records their genres."""
    return {
        "note": ["From the music styles of yoyaku.io to the genres of the map. README.md explains each field.",
                 "Written by packages/pipeline/world_map from shop_styles.csv: correct it there, not here."],
        "styles": [{"slug": s.slug, "name": s.name, "records": s.records, "use": s.use, "genres": list(s.genres)}
                   for s in world.shop_styles],
    }
