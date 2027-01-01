"""The files of "Browse through time": how many records each genre has per year, and the
records to show for each of them.

    python -m packages.pipeline.time_map --rows DIR --output packages/web/public/data/time

DIR holds the *.tsv files that time_extract.py wrote from the monthly release file of
Discogs (CC0). A record that was pressed several times counts once, in the year of its
first dated pressing; the number of its pressings says how much it was wanted.
The files are too large for git (they change every month): they are copied to the server.
Several processes share the work, each with its own part of the works.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import re
import unicodedata
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from pathlib import Path

TABLES = Path(__file__).parent / "world_map" / "tables"
FIRST, LAST = 1950, date.today().year
SHOWN = 48  # records per genre and year
TRACKS = 4
SLICES = 12


# The music that the map of World does not show: one family per genre of Discogs, which holds
# every record of that genre, and the styles that people filed most records under.
MORE = (
    ("rock", "Rock & Metal", 12, "Rock"),
    ("pop", "Pop & Chanson", 330, "Pop"),
    ("folk", "Folk, Country & World", 100, "Folk, World, & Country"),
    ("classical", "Classical", 45, "Classical"),
    ("blues", "Blues", 220, "Blues"),
    ("latin", "Latin", 35, "Latin"),
    ("screen", "Film & Stage", 195, "Stage & Screen"),
    ("spoken", "Spoken Word & Kids", 285, "Non-Music|Children's|Brass & Military"),
)
STYLES_OF = {
    "rock": "Punk|Pop Rock|Alternative Rock|Indie Rock|Hard Rock|Rock & Roll|Heavy Metal|Black Metal|Death Metal"
            "|Psychedelic Rock|Folk Rock|Garage Rock|Prog Rock|Thrash|Blues Rock|Classic Rock",
    "pop": "Vocal|Ballad|Chanson|Schlager|Indie Pop|Europop|J-pop|Kayōkyoku|K-pop|City Pop",
    "folk": "Folk|Country|African|Gospel|Celtic|Laïkó|Bluegrass|Flamenco|Hindustani|Fado",
    "classical": "Romantic|Classical|Baroque|Modern|Contemporary|Opera|Choral|Renaissance|Impressionist",
    "blues": "Country Blues|Electric Blues|Chicago Blues|Delta Blues|Jump Blues",
    "latin": "Cumbia|Bolero|Tango|MPB|Ranchera|Merengue|Rumba",
    "screen": "Soundtrack|Score|Theme|Musical|Bollywood|Video Game Music",
    "spoken": "Spoken Word|Comedy|Story|Poetry|Radioplay|Marches|Brass Band",
}
POP = {"Pop", "Rock"}


def plain(name: str) -> str:
    letters = unicodedata.normalize("NFKD", name.lower()).encode("ascii", "ignore").decode()
    return re.sub("[^a-z0-9]+", "-", letters).strip("-")


def more() -> tuple[dict[str, str], dict[str, tuple[str, str]], list[dict]]:
    """Genre of Discogs -> family; style -> (family, slug); and the genres of these families."""
    whole, own, genres = {}, {}, []
    for family, name, _, discogs in MORE:
        whole.update(dict.fromkeys(discogs.split("|"), family))
        genres.append({"slug": f"all-{family}", "name": f"All {name}", "family": family})
        for style in STYLES_OF[family].split("|"):
            slug = f"{family}-{plain(style)}"
            own[style.lower()] = (family, slug)
            genres.append({"slug": slug, "name": style, "family": family})
    return whole, own, genres


def styles() -> dict[str, list[str]]:
    """Discogs style (lower case) -> genres of the map."""
    found: dict[str, list[str]] = defaultdict(list)
    with (TABLES / "genres.csv").open(encoding="utf-8") as file:
        for row in csv.DictReader(file):
            for style in row["discogs_styles"].split("|"):
                if style:
                    found[style.lower()].append(row["slug"])
    return found


def weight(pressings: int, heard: int, genres: int, pop: bool, vinyl: bool) -> float:
    """How far in front a record stands: how often it was pressed and how many excerpts
    people added to it. A pop or rock hit that also bears the style of a club genre, and a
    record filed under many genres, stand further back."""
    value = math.log2(1 + pressings) * (1 + heard / 4) / math.sqrt(genres)
    return round(value * (.35 if pop else 1) * (1.3 if vinyl else 1), 3)


def order(record: list) -> tuple:
    return not record[6], -record[7], record[0]


def short(name: str, artist: str) -> str:
    """The name of a video without the artist, who stands above it already."""
    rest = name[len(artist):].lstrip(" \u200e-\u2013\u2014:") if name.lower().startswith(artist.lower()) else ""
    return rest or name


def read(job: tuple[str, int]) -> tuple[dict, dict]:
    """One slice of the works: counts and the best records, by (genre, year)."""
    folder, part = job
    known = styles()
    whole, own, _ = more()
    works: dict[int, list] = {}
    for path in sorted(Path(folder).glob("*.tsv")):
        with path.open(encoding="utf-8") as file:
            for line in file:
                cells = line.rstrip("\n").split("\t")
                if len(cells) != 14:
                    continue
                release, master = int(cells[0]), int(cells[1])
                key = master or -release
                if key % SLICES != part:
                    continue
                broad, narrow = cells[5].split("|"), [style.lower() for style in cells[6].split("|")]
                # "Hardcore" is techno for some and punk for others: the genre of Discogs tells.
                genres = {g for style in narrow if style != "hardcore" or "Electronic" in broad
                          for g in known.get(style, ())}
                families = {whole[g] for g in broad if g in whole}
                genres |= {f"all-{family}" for family in families}
                genres |= {own[style][1] for style in narrow if style in own and own[style][0] in families}
                if not genres:
                    continue
                year = int(cells[3])
                if not FIRST <= year <= LAST:
                    year = 9999
                # First the dated ones, the main release, vinyl, then the lowest number.
                rank = (year, cells[2] != "1", "Vinyl" not in cells[7], release)
                tracks = [v.split("~") for v in cells[13].split("|") if v]
                pop = bool(POP & set(broad))
                vinyl = "Vinyl" in cells[7]
                work = works.get(key)
                if work is None:
                    works[key] = [rank, cells[9], cells[10], cells[11], cells[4], 1, tracks, genres, pop, vinyl]
                    continue
                work[5] += 1
                work[7] |= genres
                work[8] |= pop
                work[9] |= vinyl
                if len(tracks) > len(work[6]):
                    work[6] = tracks
                if rank < work[0]:
                    work[0], work[1:5] = rank, [cells[9], cells[10], cells[11], cells[4]]
    counts: dict = defaultdict(int)
    best: dict = defaultdict(list)
    dated = 0
    for (year, _, _, release), artist, title, label, country, pressings, tracks, genres, pop, vinyl in works.values():
        if year == 9999:
            continue
        shown = [[video, short(name, artist)] for video, _, name in (t for t in tracks if len(t) == 3)][:TRACKS]
        record = [release, artist, title, "" if label == "Not On Label" else label, country, pressings, shown]
        dated += 1
        # The styles count, not the "All ..." that every record of a family bears.
        narrow = max(1, sum(not g.startswith("all-") for g in genres))
        for genre in genres:
            at_home = genre.startswith(("all-", "rock-", "pop-"))
            counts[genre, year] += 1
            best[genre, year].append([*record, weight(pressings, len(tracks), narrow, pop and not at_home, vinyl)])
    return dict(counts), {key: sorted(rows, key=order)[:SHOWN] for key, rows in best.items()}, dated


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rows", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--processes", type=int, default=6)
    given = parser.parse_args()
    given.output.mkdir(parents=True, exist_ok=True)
    counts: dict = defaultdict(int)
    best: dict = defaultdict(list)
    total = 0
    with ProcessPoolExecutor(given.processes) as pool:
        for some, rows, works in pool.map(read, [(given.rows, i) for i in range(SLICES)]):
            total += works
            for key, n in some.items():
                counts[key] += n
            for key, found in rows.items():
                best[key] += found
    world = json.loads((Path(__file__).parents[1] / "web/public/data/map.json").read_text(encoding="utf-8"))
    years = range(FIRST, LAST + 1)
    genres = []
    exact = {slug for slugs in styles().values() for slug in slugs}
    # A genre without a style of its own at Discogs cannot be told apart by year: left out.
    for genre in [*(g for g in world["genres"] if g["slug"] in exact), *more()[2]]:
        slug = genre["slug"]
        genres.append({"slug": slug, "name": genre["name"], "family": genre["family"], "counts": [counts[slug, y] for y in years]})
        shown = {y: [r[:7] for r in sorted(best[slug, y], key=order)[:SHOWN]] for y in years if (slug, y) in best}
        (given.output / f"{re.sub('[^a-z0-9-]', '-', slug)}.json").write_text(json.dumps(shown, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    families = [{key: family[key] for key in ("id", "name", "hue")} for family in world["families"]]
    families += [{"id": family, "name": name, "hue": hue} for family, name, hue, _ in MORE]
    (given.output / "years.json").write_text(json.dumps(
        {"first": FIRST, "last": LAST, "total": total, "families": families, "genres": genres},
        ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{total:,} works, {sum(counts.values()):,} places on the map")


if __name__ == "__main__":
    main()
