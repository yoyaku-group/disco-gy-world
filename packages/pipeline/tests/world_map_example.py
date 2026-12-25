"""The invented example of the map of the site: 44 genres that do not exist, in fixtures/world_map.

    input/        the CSV files, as the plan of the map asks for them
    reference/    invented addresses of an earlier site, styles of a shop, kept counts
    expected/     the files of the site that come out of them
"""

import csv
import json
import shutil
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))

from packages.pipeline.world_map.__main__ import main  # noqa: E402

EXAMPLE = Path(__file__).parent / "fixtures" / "world_map"
DAY = "2026-12-25"              # the date in expected/map.json
OLD = "FROM-THE-OLD-MAP"        # written in everything that must never be read


def copy(folder: Path) -> Path:
    """The example in a folder where a test may change it."""
    for part in ("input", "reference"):
        shutil.copytree(EXAMPLE / part, folder / part)
    return folder


def rows(folder: Path, name: str) -> list:
    with open(folder / "input" / name, encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def write(folder: Path, name: str, lines: list) -> None:
    with open(folder / "input" / name, "w", encoding="utf-8", newline="") as file:
        table = csv.DictWriter(file, lines[0].keys(), lineterminator="\n")
        table.writeheader()
        table.writerows(lines)


def run(command: str, folder: Path, *more: object) -> int:
    return main([command, "--input", str(folder / "input"), "--reference", str(folder / "reference"),
                 *map(str, more)])


def read(folder: Path, name: str) -> dict:
    return json.loads((folder / name).read_text(encoding="utf-8"))


def releases() -> list:
    """Invented: the styles of each release. One belongs to two genres, others have two styles of one genre."""
    found = [[], ["Unheard Of"], ["Deep Quay", "Harbour"]]
    for position, genre in enumerate(rows(EXAMPLE, "genres.csv")):
        styles = [style.lstrip("~") for style in genre["discogs_styles"].split("|")]
        found += [["Unheard Of", *styles] if n % 2 else styles[:1] for n in range(3 + position * 29 % 101)]
    return found


def database(path: Path) -> Path:
    """An invented database of releases. Its other tables hold what must stay unread."""
    lines = [(json.dumps(styles),) for styles in releases()] + [(None,)]
    connection = sqlite3.connect(path)
    connection.execute("CREATE TABLE releases (styles TEXT)")
    connection.executemany("INSERT INTO releases VALUES (?)", lines)
    for table in ("genres", "genre_links", "taxonomy_bridge"):
        connection.execute(f"CREATE TABLE {table} (slug TEXT)")
        connection.execute(f"INSERT INTO {table} VALUES ('{OLD}')")
    connection.commit()
    connection.close()
    return path
