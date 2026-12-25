"""python -m packages.pipeline.world_map build|check: see README.md."""

import argparse
import gzip
import json
import os
import sqlite3
import sys
from datetime import date
from pathlib import Path

from . import picture
from .check import World, read_world
from .counts import STORE, CountsMissing, count_releases, kept_counts, kept_total
from .geometry import distance
from .layout import CannotPlace
from .output import VERSION, alike, cities_file, covered, genres_file, map_file, style_map_file, without_route
from .places import NOTICED, moves, places_file, read_places
from .places import STORE as PLACES

ROOT = Path(__file__).resolve().parents[3]
SITE = ROOT / "packages" / "web" / "public" / "data"
SHOP = ROOT / "packages" / "api" / "shop"
DATABASE = ROOT / "data" / "discoworld.db"
REFERENCE = Path(__file__).resolve().parent / "reference"
HEAVIEST = 25 * 1024        # bytes of map.json once compressed: the contract
# What the map of version 1 left behind. Nothing here opens these files.
VERSION_1 = ("world.json", "arcs.json", "curated_paths.json", "genre_planet.json", "genre_heightmap.png",
             "genre_heightmap_meta.json", "release_particles.json")


class Refused(Exception):
    """The files do not make a map. The message says why."""


def main(arguments: list | None = None) -> int:
    args = _arguments().parse_args(arguments)
    try:
        return args.run(args)
    except (Refused, CountsMissing, CannotPlace, picture.NoBrowser, sqlite3.Error) as error:
        print(f"REFUSED: {error}", file=sys.stderr)
        return 1


def _arguments() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m packages.pipeline.world_map", description="The map of the site.")
    commands = parser.add_subparsers(required=True)
    build = commands.add_parser("build", help="write the files of the site")
    build.add_argument("--output", type=Path, required=True, help="folder for map.json, genres.json, cities.json")
    build.add_argument("--database", type=Path, metavar="FILE",
                       help="database of releases, to count them again (default: data/discoworld.db when it is there)")
    build.add_argument("--date", type=date.fromisoformat, default=date.today(), help="day of the change, default today")
    build.add_argument("--picture", type=Path, metavar="FILE", help="also draw the map, .svg or .png")
    build.set_defaults(run=_build)
    check = commands.add_parser("check", help="say what is wrong with the CSV files, write nothing")
    check.add_argument("--output", type=Path, help="also prove that this folder holds what the CSV files give")
    check.set_defaults(run=_check)
    for command in (build, check):
        command.add_argument("--input", type=Path, required=True, metavar="FOLDER", help="folder of the CSV files")
        command.add_argument("--strict", action="store_true", help="refuse remarks too")
        command.add_argument("--style-map", type=Path, metavar="FILE",
                             help="default: packages/api/shop/style_map.json for the folder of the site, "
                                  "else style_map.json in the output folder")
        command.add_argument("--new-places", action="store_true",
                             help="draw the whole map again: every genre moves, and visitors no longer find it")
        command.add_argument("--reference", type=Path, default=REFERENCE, help=argparse.SUPPRESS)
    return parser


def _build(args: argparse.Namespace) -> int:
    world = _read(args)
    store = args.reference / STORE
    counts, new = _counts(args.database, store, world.genres)
    known = read_places(args.reference / PLACES)
    files, drawn = _files(world, counts, args, args.date.isoformat())
    _judge(drawn, counts, world, args)
    if new:
        files[store] = dump(counts)
    for path, text in files.items():
        _write(path, text)
    if args.picture:
        picture.save(drawn, args.picture)
    _tell(world, counts, drawn, files, "counted now" if new else "counted by an earlier build")
    _tell_moves(known, drawn)
    left = _version_1(args.output)
    if left:
        print(f"Files of version 1 still in {args.output}, to delete with the code that reads them: {', '.join(left)}")
    return 0


def _counts(database: Path | None, store: Path, genres: list) -> tuple:
    """The number of releases of each genre, and whether it was counted now."""
    if database:
        if not database.exists():
            raise Refused(f"there is no database {database}")
        return count_releases(database, genres), True
    if DATABASE.exists():
        counts = count_releases(DATABASE, genres)
        if counts["total"] >= kept_total(store):
            return counts, True
        # A database made for tests must not shrink the map.
        print(f"{DATABASE} holds {counts['total']} releases, the kept counts come from {kept_total(store)}: "
              "they are used. To count again all the same: --database FILE")
    return kept_counts(store, genres), False


def _check(args: argparse.Namespace) -> int:
    world = _read(args)
    print(f"The CSV files are good: {_size(world)}.")
    _tell_routes(world)
    if args.output:
        counts = kept_counts(args.reference / STORE, world.genres)
        files, drawn = _files(world, counts, args, None)
        _judge(drawn, counts, world, args)
        wrong = [str(path) for path, text in files.items() if not _same(path, text)]
        if wrong:
            raise Refused(f"not what the CSV files give, build again: {', '.join(wrong)}")
        left = _version_1(args.output)
        if left:
            raise Refused(f"files of version 1 are still in {args.output}: {', '.join(left)}")
        print(f"{args.output} holds what they give.")
    return 0


def _read(args: argparse.Namespace) -> World:
    world, problems = read_world(args.input, args.reference)
    for remark in problems.remarks:
        print(f"remark: {remark}", file=sys.stderr)
    for error in problems.errors:
        print(f"error: {error}", file=sys.stderr)
    if problems.errors or (args.strict and problems.remarks):
        raise Refused(f"{len(problems.errors)} error(s) and {len(problems.remarks)} remark(s) in {args.input}. "
                      "Nothing was written.")
    return world


def _judge(drawn: dict, counts: dict, world: World, args: argparse.Namespace) -> None:
    """The remarks that need the drawn map or the releases."""
    written = {style for genre in world.genres for style in (*genre.styles, *genre.wide_styles)}
    remarks = [f"genres.csv: no release carries the Discogs style \"{style}\". Is it spelt as Discogs does?"
               for style in counts["unknown"] if style in written]
    remarks += [f"families.csv: \"{one}\" and \"{two}\" touch and have nearly the same hue, change one"
                for one, two in alike(drawn)]
    remarks += [f"families.csv: the names of \"{one}\" and \"{two}\" cover each other on a phone, a shorter one helps"
                for one, two in covered(drawn)]
    for remark in remarks:
        print(f"remark: {remark}", file=sys.stderr)
    if remarks and args.strict:
        raise Refused(f"{len(remarks)} remark(s) on the drawn map. Nothing was written.")


def _files(world: World, counts: dict, args: argparse.Namespace, today: str | None) -> tuple:
    """Every file of the site as text, ready to be written, and the drawn map."""
    drawn = map_file(world, counts, {} if args.new_places else read_places(args.reference / PLACES))
    contents = {args.output / "map.json": drawn, args.output / "genres.json": genres_file(world, drawn),
                args.output / "cities.json": cities_file(world)}

    def dated(day: str | None) -> dict:
        drawn["meta"]["generatedAt"] = day
        return {path: dump(content) for path, content in contents.items()}

    # The date is the one of the last change: the same map built again gives the same bytes.
    before = _date_there(args.output / "map.json")
    files = dated(before or today)
    if before and today and not all(_same(path, text) for path, text in files.items()):
        files = dated(today)
    weight = _compressed(files[args.output / "map.json"])
    if weight > HEAVIEST:
        raise Refused(f"map.json weighs {weight} bytes compressed, {HEAVIEST} at most. "
                      "Shorten the texts of families.csv and the periods of genres.csv")
    the_site = args.output.resolve() == SITE
    files[args.style_map or (SHOP if the_site else args.output) / "style_map.json"] = dump(style_map_file(world))
    if the_site:                # a trial starts from the places of the site, and does not change them
        files[args.reference / PLACES] = dump(places_file(drawn))
    return files, drawn


def _date_there(path: Path) -> str | None:
    """The date of the map of version 2 that an earlier build left there."""
    try:
        meta = json.loads(path.read_text(encoding="utf-8"))["meta"]
        return meta["generatedAt"] if meta["version"] == VERSION else None
    except (FileNotFoundError, ValueError, KeyError):
        return None


def _same(path: Path, text: str) -> bool:
    return path.exists() and path.read_text(encoding="utf-8") == text


def dump(content: dict) -> str:
    """Compact JSON, one entry per line: git shows what changed."""
    def short(value: object) -> str:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)

    def lines(value: object) -> str:
        if isinstance(value, dict) and value:
            return "{\n" + ",\n".join(f"{short(key)}:{short(entry)}" for key, entry in value.items()) + "\n}"
        if isinstance(value, list) and value:
            return "[\n" + ",\n".join(map(short, value)) + "\n]"
        return short(value)

    return "{\n" + ",\n".join(f"{short(key)}:{lines(value)}" for key, value in content.items()) + "\n}\n"


def _write(path: Path, text: str) -> None:
    """All of the file or nothing: a site that is being served never sees half of it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    unfinished = path.with_name(f".{path.name}.new")
    unfinished.write_text(text, encoding="utf-8")
    os.replace(unfinished, path)


def _compressed(text: str) -> int:
    return len(gzip.compress(text.encode(), 6))


def _version_1(folder: Path) -> list:
    return [name for name in VERSION_1 if (folder / name).exists()]


def _size(world: World) -> str:
    return (f"{len(world.genres)} genres in {len(world.families)} families, {len(world.links)} links, "
            f"{len(world.records)} records, {len(world.walks)} walks, {len(world.cities)} cities")


def _tell(world: World, counts: dict, drawn: dict, files: dict, when: str) -> None:
    points = [(genre["x"], genre["z"]) for genre in drawn["genres"]]
    closest = min(distance(a, b) for i, a in enumerate(points) for b in points[:i])
    width, height = (max(p[axis] for p in points) - min(p[axis] for p in points) for axis in (0, 1))
    print(f"{_size(world)}.")
    print(f"The map is {width:.0f} units wide and {height:.0f} high, the closest hills are {closest:.1f} apart.")
    print(f"Releases: {counts['total']} in the {counts['source']}, {when}.")
    _tell_routes(world)
    for path, text in files.items():
        print(f"{len(text.encode()) / 1024:8.1f} KB, {_compressed(text) / 1024:5.1f} compressed   {path}")


def _tell_routes(world: World) -> None:
    routes = cities_file(world)["routes"]
    linked = {route[end] for route in routes for end in ("from", "to")}
    print(f"Earth view: {len(routes)} routes between {len(linked)} of the {len(world.cities)} cities.")
    lost = without_route(world)
    if lost:
        print("Birthplaces that are no city of cities.csv, so without a route: "
              + ", ".join(f"{place} ({times})" for place, times in lost))


def _tell_moves(known: dict, drawn: dict) -> None:
    """What a visitor who comes back will not find where it was."""
    if not known:
        print("Every place is new: this is the first map.")
        return
    moved = moves(known, drawn)
    far = [slug for away, slug in moved if away > NOTICED]
    slugs = {genre["slug"] for genre in drawn["genres"]}
    print(f"Places: {len(slugs & known.keys())} genres that visitors know, {len(slugs - known.keys())} new, "
          f"{len(known.keys() - slugs)} gone. "
          f"The one that moved the most moved {moved[0][0] if moved else 0:.1f} units.")
    if far:
        more = f" and {len(far) - 8} more" if len(far) > 8 else ""
        print(f"MOVED more than {NOTICED:g} units: {len(far)} of them. {', '.join(far[:8])}{more}")


if __name__ == "__main__":
    sys.exit(main())
