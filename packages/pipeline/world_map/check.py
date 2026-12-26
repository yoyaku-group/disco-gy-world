"""The rules of the map. Reads the CSV files and returns the map, or everything that is wrong with them.

An error refuses the map: the site would show something false, or break. A remark says that
the plan is not met yet (too few records, a text a little short); the map is built all the same.
"""

import html
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
from difflib import get_close_matches
from pathlib import Path

from .geometry import pieces
from .source import COLUMNS, REFERENCE, Problems, Row, read_folder

SLUG = re.compile(r"[a-z0-9]+")
ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
VIDEO = re.compile(r"(?:https?://(?:www\.|music\.|m\.)?(?:youtube\.com/watch\?v=|youtu\.be/))?"
                   r"([A-Za-z0-9_-]{11})(?:[?&].*)?")
TAG = re.compile(r"</?[a-zA-Z][^>]*>")
CODE = re.compile(r"&#?\w+;")        # &amp; is one, the & of "house&parade" is not
NAME = 40                           # characters: more would cover the map
ROUTE_REASON = 80                   # characters: a route is read without the names of its two cities
ADDRESSES = ("evidence", "text_sources", "sources", "video")
USES = ("exact", "wide", "none")
COMPILATIONS = ("various", "various artists")       # not one artist


@dataclass(frozen=True)
class Family:
    id: str
    name: str
    hue: int
    text: str


@dataclass(frozen=True)
class Genre:
    slug: str
    name: str
    family: str
    year: int
    period: str
    birthplace: str
    also: tuple
    styles: tuple           # Discogs styles that mean this genre and nothing wider
    wide_styles: tuple
    text: str


@dataclass(frozen=True)
class Link:
    start: str
    end: str
    year: int
    reason: str


@dataclass(frozen=True)
class Record:
    genre: str
    artist: str
    title: str
    label: str
    year: int
    discogs_id: int
    video: str | None
    why: str


@dataclass(frozen=True)
class Route:
    start: str              # ids of cities.csv
    end: str
    year: int
    genre: str
    reason: str


@dataclass(frozen=True)
class ShopStyle:
    slug: str
    name: str
    records: int            # in the shop, sold or not: the rarest style says the most about a record
    use: str
    genres: tuple


@dataclass(frozen=True)
class Walk:
    id: str
    title: str
    text: str
    stops: tuple            # (genre, note)


@dataclass(frozen=True)
class City:
    id: str
    name: str
    country: str
    lat: float
    lng: float
    genres: tuple
    period: str
    text: str


@dataclass
class World:
    """The map as the CSV files say it, checked. Lists are in the order of the site."""

    families: list = field(default_factory=list)
    genres: list = field(default_factory=list)
    links: list = field(default_factory=list)
    moved: dict = field(default_factory=dict)
    shop_styles: list = field(default_factory=list)
    records: list = field(default_factory=list)
    walks: list = field(default_factory=list)
    cities: list = field(default_factory=list)
    routes: list = field(default_factory=list)


def read_world(folder: Path, reference: Path) -> tuple:
    """(World, Problems). The World is only to be used when there is no error."""
    problems = Problems()
    tables = read_folder(folder, COLUMNS, problems)
    known = read_folder(reference, REFERENCE, problems)
    return _Reader(tables, known, problems).read(), problems


class _Reader:
    """Judges every file that could be read. A rule that needs another one is left out."""

    def __init__(self, tables: dict, reference: dict, problems: Problems):
        self.tables, self.problems = tables, problems
        self.old_slugs = [row["slug"] for row in reference["old_slugs.csv"]]
        self.shop = {row["slug"]: row for row in reference["shop_styles.csv"]}
        self.slugs = {row["slug"] for row in tables["genres.csv"]} - {""}
        self.world = World()

    def read(self) -> World:
        for row in (row for rows in self.tables.values() for row in rows):
            for column, value in row.cells.items():
                if column not in ADDRESSES and _html(value):
                    self.refuse(row, f"{column} holds HTML, plain text only: \"{value[:40]}\"")
                hidden = [mark for mark in value if unicodedata.category(mark) in ("Cc", "Cf")]
                if hidden:
                    self.refuse(row, f"{column} holds a character that nobody sees (U+{ord(hidden[0]):04X}): "
                                     "write the cell again by hand")
        self.families()
        self.genres()
        self.links()
        self.moved()
        self.shop_styles()
        self.records()
        self.walks()
        self.cities()
        self.routes()
        return self.world

    # --- small readers ---------------------------------------------------------------

    def whole(self, *files: str) -> bool:
        """These files were read to their end, so what is not there really lacks."""
        return not self.problems.unread.intersection(files)

    def refuse(self, row: Row, text: str) -> None:
        self.problems.refuse(row.place, text)

    def remark(self, row: Row, text: str) -> None:
        self.problems.remark(row.place, text)

    def plan(self, place: str, what: str, found: int, least: int, most: int) -> None:
        """A number that the plan of the map gives. Missing it does not break the site."""
        if self.whole(place) and not least <= found <= most:
            wanted = least if least == most else f"{least} to {most}"
            self.problems.remark(place, f"{found} {what}, the plan is {wanted}")

    def once(self, seen: dict, key: object, row: Row, what: str) -> None:
        """Remember a key, refuse it the second time."""
        if seen.setdefault(key, row.line) != row.line:
            self.refuse(row, f"{what} is there twice, first on line {seen[key]}")

    def text(self, row: Row, column: str, most: int | None = None, least: int = 1) -> str:
        value = row[column]
        if not value:
            self.refuse(row, f"no {column}")
        elif most and len(value) > most:
            self.refuse(row, f"{column} has {len(value)} characters, {most} at most: \"{value[:40]}...\"")
        elif len(value) < least:
            self.remark(row, f"{column} has {len(value)} characters, the plan is {least} or more")
        return value

    def number(self, row: Row, column: str, least: float, most: float, kind: type = int) -> int | float:
        try:
            value = kind(row[column])
        except ValueError:
            self.refuse(row, f"{column} is \"{row[column]}\", a number is needed")
            return least
        if not least <= value <= most:
            self.refuse(row, f"{column} is {value}, it must be from {least} to {most}")
            return least
        return value

    def year(self, row: Row) -> int:
        return self.number(row, "year", 1880, date.today().year)

    def names(self, row: Row, column: str) -> tuple:
        """A cell that holds several values separated by |."""
        values = tuple(value.strip() for value in row[column].split("|") if value.strip())
        for value, times in Counter(values).items():
            if times > 1:
                self.refuse(row, f"\"{value}\" is there twice in {column}")
        return values

    def genre(self, row: Row, column: str, slug: str | None = None) -> str:
        """The slug of a genre that exists."""
        slug = row[column] if slug is None else slug
        if slug not in self.slugs and self.whole("genres.csv"):
            self.refuse(row, f"unknown genre \"{slug}\" in {column}{self.hint(slug)}")
        return slug

    def genres_in(self, row: Row) -> tuple:
        return tuple(self.genre(row, "genres", slug) for slug in self.names(row, "genres"))

    def hint(self, wrong: str) -> str:
        moved = {row["old_slug"]: row["new_slug"] for row in self.tables["moved.csv"]}
        if moved.get(wrong) in self.slugs:
            return f". It is now \"{moved[wrong]}\""
        for row in self.tables["genres.csv"]:
            if wrong.casefold() == row["name"].casefold():
                return f". Write its slug, \"{row['slug']}\""
        return _guess(wrong, self.slugs)

    # --- one method for each file ----------------------------------------------------

    def families(self) -> None:
        ids, names, orders, found = {}, {}, {}, []
        size = Counter(row["family"] for row in self.tables["genres.csv"])
        for row in self.tables["families.csv"]:
            family = Family(self.text(row, "id"), self.text(row, "name", NAME), self.number(row, "hue", 0, 359),
                            self.text(row, "text"))
            order = self.number(row, "order", 0, 999)
            self.once(ids, family.id, row, f"family \"{family.id}\"")
            self.once(names, family.name.casefold(), row, f"the name \"{family.name}\"")
            self.once(orders, order, row, f"order {order}")
            if family.id and not ID.fullmatch(family.id):
                self.refuse(row, f"id \"{family.id}\": lowercase letters, digits and - only")
            if family.id and not size[family.id] and self.whole("genres.csv"):
                self.refuse(row, f"family \"{family.id}\" has no genre")
            elif self.whole("genres.csv"):
                self.plan(row.place, f"genres in family \"{family.id}\"", size[family.id], 4, 18)
            if len(family.text) > 160:
                self.remark(row, f"text has {len(family.text)} characters, one plain sentence is enough")
            found.append((order, family))
        self.world.families = [family for _, family in sorted(found, key=lambda pair: pair[0])]
        self.plan("families.csv", "families", len(found), 10, 14)

    def genres(self) -> None:
        slugs, names, called, exact = {}, {}, {}, {}
        rows = self.tables["genres.csv"]
        ids = {row["id"] for row in self.tables["families.csv"]}
        for row in rows:
            styles = self.names(row, "discogs_styles")
            genre = Genre(
                self.text(row, "slug"), self.text(row, "name", NAME), self.text(row, "family"), self.year(row),
                self.text(row, "period"), row["birthplace"], self.names(row, "also"),
                tuple(style for style in styles if not style.startswith("~")),
                tuple(style[1:].strip() for style in styles if style.startswith("~")),
                self.text(row, "text", 320, 160))
            self.once(slugs, genre.slug, row, f"genre \"{genre.slug}\"")
            self.once(names, genre.name.casefold(), row, f"the name \"{genre.name}\"")
            if (genre.slug and not SLUG.fullmatch(genre.slug) and genre.slug not in self.old_slugs
                    and self.whole("old_slugs.csv")):
                self.refuse(row, f"slug \"{genre.slug}\": lowercase letters and digits only")
            if genre.family and genre.family not in ids and self.whole("families.csv"):
                self.refuse(row, f"unknown family \"{genre.family}\"{_guess(genre.family, ids)}")
            if not styles:
                self.remark(row, f"\"{genre.slug}\" has no Discogs style, so no number of releases")
            if not row["evidence"]:
                self.remark(row, "no evidence that the name is used")
            for name in dict.fromkeys(name.casefold() for name in (genre.name, *genre.also)):
                if called.setdefault(name, genre.slug) != genre.slug:
                    self.remark(row, f"\"{name}\" also names \"{called[name]}\": a search finds both")
            for style in genre.styles:
                if exact.setdefault(style.casefold(), genre.slug) != genre.slug:
                    self.remark(row, f"the Discogs style \"{style}\" also means \"{exact[style.casefold()]}\": "
                                     "put ~ in front of it for the narrower genre")
            self.world.genres.append(genre)
        rank = {family.id: i for i, family in enumerate(self.world.families)}
        self.world.genres.sort(key=lambda g: (rank.get(g.family, 0), g.year, g.slug))
        self.plan("genres.csv", "genres", len(rows), 110, 140)

    def links(self) -> None:
        born = {genre.slug: genre.year for genre in self.world.genres}
        pairs, reasons, degree = {}, {}, Counter()
        for row in self.tables["links.csv"]:
            link = Link(self.genre(row, "from"), self.genre(row, "to"), self.year(row), self.text(row, "reason", 60))
            if link.start == link.end:
                self.refuse(row, f"\"{link.start}\" is linked with itself")
                continue
            self.once(pairs, (link.start, link.end), row, f"the link {link.start} -> {link.end}")
            if not row["evidence"]:
                self.remark(row, "no evidence")
            first = reasons.setdefault(link.reason.casefold(), row.line)
            if first != row.line:
                self.remark(row, f"same reason as line {first}: \"{link.reason}\"")
            degree.update((link.start, link.end))
            self.world.links.append(link)
            if link.start not in born or link.end not in born:
                continue
            start, end = born[link.start], born[link.end]
            if start > end:
                self.refuse(row, f"loop in time: \"{link.start}\" appeared in {start}, "
                                 f"it cannot lead to \"{link.end}\", which appeared in {end}")
            elif link.year < start:
                self.refuse(row, f"loop in time: the link is of {link.year}, \"{link.start}\" appeared in {start}")
            elif not end <= link.year <= end + 5:
                self.remark(row, f"the link is of {link.year}, but \"{link.end}\" appeared in {end}")
        # Without the list of genres, the links can still turn in a circle.
        slugs = sorted(self.slugs if self.whole("genres.csv")
                       else {slug for link in self.world.links for slug in (link.start, link.end)})
        for loop in _loops(slugs, self.world.links):
            self.problems.refuse("links.csv", "loop in time: " + " -> ".join(loop))
        if self.whole("links.csv"):
            for row in self.tables["genres.csv"]:
                if row["slug"] and degree[row["slug"]] < 2:
                    self.refuse(row, f"\"{row['slug']}\" has {degree[row['slug']]} link in links.csv, "
                                     "two are needed")
        groups = _groups(sorted(self.slugs), self.world.links)
        if groups > 1 and self.whole("genres.csv", "links.csv"):
            self.problems.remark("links.csv", f"the genres form {groups} groups without any link between them")
        self.world.links.sort(key=lambda link: (link.year, link.start, link.end))
        self.plan("links.csv", "links", len(self.tables["links.csv"]), 180, 280)

    def moved(self) -> None:
        seen = {}
        for row in self.tables["moved.csv"]:
            old = self.text(row, "old_slug")
            self.once(seen, old, row, f"\"{old}\"")
            if old in self.slugs:
                self.refuse(row, f"\"{old}\" is a genre of the new map, its address must not move")
            elif old and old not in self.old_slugs and self.whole("old_slugs.csv"):
                self.remark(row, f"\"{old}\" was never an address of the site")
            self.world.moved[old] = self.genre(row, "new_slug")
        for old in self.old_slugs if self.whole("genres.csv", "moved.csv") else ():
            if old not in self.slugs and old not in seen:
                self.problems.refuse("moved.csv", f"the old address \"{old}\" has no destination")

    def shop_styles(self) -> None:
        seen, found, spelt = {}, {}, {}
        for row in self.tables["shop_styles.csv"]:
            slug, use, genres = self.text(row, "style_slug"), row["use"], self.genres_in(row)
            self.once(seen, slug, row, f"style \"{slug}\"")
            if use not in USES:
                self.refuse(row, f"use is \"{use}\", it must be one of {', '.join(USES)}")
            elif (use == "none") == bool(genres):
                self.refuse(row, f"use is \"{use}\" with {len(genres)} genres")
            if len(genres) > 3:
                self.refuse(row, f"{len(genres)} genres, 3 at most")
            if slug not in self.shop:
                if self.whole("shop_styles.csv"):
                    self.refuse(row, f"unknown shop style \"{slug}\"{_guess(slug, self.shop)}")
                continue
            there = self.shop[slug]
            found[slug] = ShopStyle(slug, there["name"], self.number(there, "records", 0, 10**7), use, genres)
        for slug in self.shop if self.whole("shop_styles.csv") else ():
            if slug not in seen:
                self.problems.refuse("shop_styles.csv", f"the shop style \"{slug}\" has no line. "
                                                        "Without a place on the map, its use is none")
        self.world.shop_styles = [found[slug] for slug in self.shop if slug in found]
        for style in self.world.shop_styles:
            twin = spelt.setdefault(re.sub(r"[\W_]+", "", style.name.casefold()), style)
            if (twin.genres, twin.use) != (style.genres, style.use):
                self.problems.remark("shop_styles.csv", f"\"{twin.slug}\" and \"{style.slug}\" are one name for the "
                                                        "site, but do not lead to the same genres")
        by_name = {style.name.casefold(): style for style in found.values()}
        for row in self.tables["genres.csv"]:
            for name in self.names(row, "shop_styles"):
                style = found.get(name) or by_name.get(name.casefold())
                if self.whole("shop_styles.csv") and (style is None or row["slug"] not in style.genres):
                    self.remark(row, f"shop_styles.csv does not send \"{name}\" to \"{row['slug']}\"")

    def records(self) -> None:
        ids, titles, videos, orders, found, artists = {}, {}, {}, {}, [], Counter()
        rank = {genre.slug: i for i, genre in enumerate(self.world.genres)}
        for row in self.tables["records.csv"]:
            video = VIDEO.fullmatch(row["video"])
            if row["video"] and not video:
                self.refuse(row, f"video \"{row['video']}\" is not the id of a YouTube video")
            record = Record(
                self.genre(row, "genre"), self.text(row, "artist"), self.text(row, "title"), self.text(row, "label"),
                self.year(row), self.number(row, "discogs_id", 1, 10**10), video[1] if video else None,
                self.text(row, "why", 80))
            order = self.number(row, "order", 0, 999)
            self.once(ids, record.discogs_id, row, f"the record with discogs_id {record.discogs_id}")
            self.once(titles, (record.artist.casefold(), record.title.casefold()), row,
                      f"the record \"{record.artist} - {record.title}\"")
            self.once(orders, (record.genre, order), row, f"order {order} of \"{record.genre}\"")
            if video and videos.setdefault(record.video, row.line) != row.line:
                self.remark(row, f"same video as line {videos[record.video]}")
            if record.artist.casefold() not in COMPILATIONS:
                artists[record.artist] += 1
                artists[record.artist, record.genre] += 1
            found.append((rank.get(record.genre, 0), order, record))
        self.world.records = [record for _, _, record in sorted(found, key=lambda item: item[:2])]
        for artist, times in artists.items():
            if isinstance(artist, tuple) and times > 1:
                self.problems.remark("records.csv", f"{artist[0]} is there {times} times in \"{artist[1]}\"")
            elif times > 4:
                self.problems.remark("records.csv", f"{artist} has {times} records on the map, the plan is 4 at most")
        for row in self.tables["genres.csv"] if self.whole("records.csv") else ():
            mine = [record for record in self.world.records if record.genre == row["slug"]]
            if not mine:
                self.refuse(row, f"\"{row['slug']}\" has no record in records.csv")
                continue
            self.plan("records.csv", f"records for \"{row['slug']}\"", len(mine), 4, 6)
            if sum(record.video is not None for record in mine) < 3:
                self.problems.remark("records.csv", f"fewer than 3 records of \"{row['slug']}\" have a video")

    def walks(self) -> None:
        walks = {}
        for row in self.tables["walks.csv"]:
            walks.setdefault(self.text(row, "walk_id"), []).append(row)
        for walk_id, rows in walks.items():
            said = []
            for column in ("walk_title", "walk_text"):      # on each line, or on the first one only
                lines = {row[column]: row for row in rows if row[column]}
                said.append(self.text(next(iter(lines.values()), rows[0]), column))
                if len(lines) > 1:
                    self.refuse(rows[0], f"walk \"{walk_id}\" has {len(lines)} different {column}")
            stops, orders, genres = [], {}, {}
            for row in rows:
                slug, order = self.genre(row, "genre"), self.number(row, "order", 0, 999)
                self.once(orders, order, row, f"order {order} of walk \"{walk_id}\"")
                self.once(genres, slug, row, f"\"{slug}\" in walk \"{walk_id}\"")
                stops.append((order, slug, self.text(row, "note", 140)))
            self.plan(rows[0].place, f"stops in walk \"{walk_id}\"", len(stops), 5, 7)
            self.world.walks.append(Walk(walk_id, *said, tuple((slug, note) for _, slug, note in sorted(stops))))
        self.plan("walks.csv", "walks", len(walks), 8, 8)

    def cities(self) -> None:
        ids, names = {}, {}
        for row in self.tables["cities.csv"]:
            city = City(
                self.text(row, "id"), self.text(row, "name", NAME), self.text(row, "country"),
                self.number(row, "lat", -90, 90, float), self.number(row, "lng", -180, 180, float),
                self.genres_in(row), self.text(row, "period"), self.text(row, "text", 220, 90))
            self.once(ids, city.id, row, f"city \"{city.id}\"")
            self.once(names, (city.name.casefold(), city.country.casefold()), row, f"the city {city.name}")
            if not city.genres:
                self.refuse(row, f"the city {city.name} has no genre")
            else:
                self.plan(row.place, f"genres for {city.name}", len(city.genres), 1, 5)
            self.world.cities.append(city)

    def routes(self) -> None:
        """The ways from one city to another that the Earth view draws."""
        ids = {row["id"] for row in self.tables["cities.csv"]} - {""}
        born = {genre.slug: genre.year for genre in self.world.genres}
        seen = {}
        for row in self.tables["city_links.csv"]:
            route = Route(self.text(row, "from"), self.text(row, "to"), self.year(row), self.genre(row, "genre"),
                          self.text(row, "reason", ROUTE_REASON))
            for column, city in (("from", route.start), ("to", route.end)):
                if city and city not in ids and self.whole("cities.csv"):
                    self.refuse(row, f"unknown city \"{city}\" in {column}{_guess(city, ids)}")
            if route.start and route.start == route.end:
                self.refuse(row, f"the route goes from \"{route.start}\" to itself")
            self.once(seen, (route.start, route.end), row, f"the route {route.start} -> {route.end}")
            if route.genre in born and route.year < born[route.genre]:
                self.refuse(row, f"loop in time: the route is of {route.year}, \"{route.genre}\" "
                                 f"appeared in {born[route.genre]}")
            if not row["evidence"]:
                self.remark(row, "no evidence")
            self.world.routes.append(route)
        self.world.routes.sort(key=lambda route: (route.year, route.start, route.end))


def _html(value: str) -> bool:
    return bool(TAG.search(value)) or any(html.unescape(code) != code for code in CODE.findall(value))


def _guess(wrong: str, known: Iterable) -> str:
    close = get_close_matches(wrong.casefold(), sorted(known), 1)
    return f". Is it \"{close[0]}\"?" if close else ""


def _groups(slugs: list, links: list) -> int:
    rank = {slug: i for i, slug in enumerate(slugs)}
    near = [{} for _ in slugs]
    for link in links:
        if link.start in rank and link.end in rank:
            near[rank[link.start]][rank[link.end]] = near[rank[link.end]][rank[link.start]] = 1
    return len(pieces(range(len(slugs)), near, 1))


def _loops(slugs: list, links: list) -> list:
    """The ways to come back to a genre by following the links."""
    after = {slug: [] for slug in slugs}
    for link in links:
        if link.start in after and link.end in after:
            after[link.start].append(link.end)
    found, done = [], set()
    for slug in slugs:
        path, onward = [slug], [iter(after[slug])] if slug not in done else []
        while onward:
            step = next(onward[-1], None)
            if step is None:
                done.add(path.pop())
                onward.pop()
            elif step in path:
                found.append(path[path.index(step):] + [step])
            elif step not in done:
                path.append(step)
                onward.append(iter(after[step]))
    return found
