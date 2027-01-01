"""Build the read-only, edition-level catalogue from the monthly time_extract shards.

python -m packages.pipeline.world_archive --rows DIR --output data/world-archive.db
Build a fresh file. The serving database is never opened for writing.
"""
import argparse
import sqlite3
from collections import Counter
from pathlib import Path

from .time_extract import WORKERS
from .time_map import POP, more, styles, weight

# What a visitor calls the format. The first that a pressing holds counts.
FORMS = (("vinyl", ("Vinyl", "Lathe Cut", "Flexi-disc", "Acetate")), ("shellac", ("Shellac",)),
         ("cd", ("CD", "CDr", "SACD")), ("cassette", ("Cassette",)), ("file", ("File",)))


def form(names: str) -> str:
    found = set(names.split("|"))
    return next((key for key, known in FORMS if found & set(known)), "other")


def facets(db: sqlite3.Connection) -> None:
    """Country and format of every dated pressing, by genre and year, from the most wanted record
    to the least: the order of the page of the years (time_map.weight). All pressings of a record
    share one place in that order, so they stand side by side; one video is enough for all of them.

    The genres, the countries and the formats are numbers, named in `facet_name`."""
    db.create_function("weight", 5, weight, deterministic=True)
    db.executescript("""
    CREATE TEMP TABLE wanted AS SELECT work, ROW_NUMBER() OVER (ORDER BY weight(
            COUNT(*), MAX(clips), MAX(1, MAX(narrow)), MAX(pop), MAX(vinyl)) DESC, MIN(release)) AS place, MAX(clips)>0 AS heard
        FROM piece GROUP BY work;
    CREATE UNIQUE INDEX temp.by_work ON wanted(work,place,heard);
    CREATE TABLE facet_name(id INTEGER PRIMARY KEY, kind TEXT, name TEXT, UNIQUE(kind,name));
    INSERT INTO facet_name(kind,name) SELECT DISTINCT 'genre',genre FROM filing ORDER BY 2;
    INSERT INTO facet_name(kind,name) SELECT DISTINCT 'country',country FROM piece WHERE country<>'' ORDER BY 2;
    INSERT INTO facet_name(kind,name) SELECT DISTINCT 'format',form FROM piece ORDER BY 2;
    CREATE TABLE facet(genre INTEGER, year INTEGER, place INTEGER, release INTEGER, country INTEGER, format INTEGER,
        playable INTEGER, PRIMARY KEY(genre,year,place,release)) WITHOUT ROWID;
    INSERT INTO facet SELECT g.id, f.year, w.place, f.release, c.id, m.id, w.heard
        FROM filing f JOIN piece p ON p.release=f.release JOIN wanted w ON w.work=p.work
        JOIN facet_name g ON g.kind='genre' AND g.name=f.genre
        LEFT JOIN facet_name c ON c.kind='country' AND c.name=p.country
        JOIN facet_name m ON m.kind='format' AND m.name=p.form
        WHERE f.year>0 ORDER BY 1,2,3,4;
    DROP TABLE wanted;
    DROP TABLE piece;
    """)
    if db.execute("SELECT COUNT(*) FROM facet").fetchone() != db.execute(
            "SELECT COUNT(*) FROM filing WHERE year>0").fetchone():
        raise ValueError("Some pressings have no place among the countries and formats")


def build(folder: Path, target: Path, sample: int | None = None):
    files = sorted(folder.glob("r*.tsv"))
    if not files or (sample is None and (
        files != [folder / f"r{i:02d}.tsv" for i in range(WORKERS)] or
        any(not f.stat().st_size for f in files)
    )):
        raise ValueError("Missing or empty release shards")
    style_map = styles()
    broad, extra, names = more()
    counts = Counter()
    stage = target.with_suffix(".db.building")
    if target.exists() or stage.exists():
        raise FileExistsError(target)
    db = sqlite3.connect(stage)
    try:
        db.executescript("""
        PRAGMA journal_mode=OFF;
        PRAGMA synchronous=OFF;
        PRAGMA cache_size=-300000;
        CREATE TABLE edition(id INTEGER PRIMARY KEY, master INTEGER, year INTEGER, country TEXT,
            styles TEXT, format TEXT, artist TEXT, title TEXT, label TEXT, catno TEXT, videos TEXT, legacy INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE filing(genre TEXT, year INTEGER, release INTEGER, playable INTEGER);
        CREATE TABLE extra(slug TEXT PRIMARY KEY, name TEXT, family TEXT);
        CREATE TABLE volume(genre TEXT, year INTEGER, n INTEGER, PRIMARY KEY(genre,year)) WITHOUT ROWID;
        CREATE TEMP TABLE piece(release INTEGER PRIMARY KEY, work INTEGER, country TEXT, form TEXT, clips INTEGER,
            narrow INTEGER, pop INTEGER, vinyl INTEGER);
        """)
        db.executemany("INSERT INTO extra VALUES(:slug,:name,:family)", names)
        for file in files:
            records, tags, pieces = [], [], []

            def flush():
                db.executemany("INSERT INTO edition VALUES(?,?,?,?,?,?,?,?,?,?,?,0)", records)
                db.executemany("INSERT INTO filing VALUES(?,?,?,?)", tags)
                db.executemany("INSERT INTO piece VALUES(?,?,?,?,?,?,?,?)", pieces)
                records.clear()
                tags.clear()
                pieces.clear()

            with file.open(encoding="utf-8") as lines:
                for i, line in enumerate(lines):
                    if sample and i >= sample:
                        break
                    rid, master, _, date, country, genres, kinds, kind, _, artist, title, label, catno, clips = (
                        line.rstrip("\n").split("\t"))
                    year = int(date) if 1000 <= int(date) <= 2100 else 0
                    key = int(rid)
                    records.append((key, int(master) or None, year, country, kinds or genres,
                                    kind, artist, title, label, catno, clips))
                    families = genres.split("|")
                    places = {"all-" + broad[g] for g in families if g in broad}
                    for style in kinds.lower().split("|"):
                        if style != "hardcore" or "Electronic" in families:
                            places.update(style_map.get(style, ()))
                        if style in extra and "all-" + extra[style][0] in places:
                            places.add(extra[style][1])
                    counts["", year] += 1
                    # The styles count, not the "All ..." that every record of a family bears.
                    if places:
                        pieces.append((key, int(master) or -key, country, form(kind), clips.count("|") + bool(clips),
                                       sum(not place.startswith("all-") for place in places),
                                       bool(POP & set(families)), "Vinyl" in kind))
                    for place in places:
                        tags.append((place, year, key, int(bool(clips))))
                        counts[place, year] += 1
                    if len(records) >= 5000:
                        flush()
            flush()
            db.commit()
            print(file.name, "editions", sum(n for (g, y), n in counts.items() if not g), flush=True)
        db.executemany("INSERT INTO volume VALUES(?,?,?)", [(g, y, n) for (g, y), n in counts.items()])
        for sql in (
            "CREATE INDEX by_genre ON filing(genre,year,release,playable)",
            "CREATE INDEX by_year ON edition(year,id)",
            "CREATE INDEX by_master ON edition(master,year) WHERE master IS NOT NULL",
            "CREATE VIRTUAL TABLE words USING fts5(title,artist,label,catno,styles,content='',detail=none,columnsize=0)",
            "INSERT INTO words(rowid,title,artist,label,catno,styles) SELECT id,title,artist,label,catno,styles FROM edition",
        ):
            print(sql[:52], flush=True)
            db.execute(sql)
            db.commit()
        print("countries and formats", flush=True)
        facets(db)
        db.commit()
        if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise ValueError("Catalogue validation failed")
        if db.execute("SELECT COUNT(*) FROM edition").fetchone()[0] != sum(
                n for (g, _), n in counts.items() if not g):
            raise ValueError("Some editions were lost")
    finally:
        db.close()
    target.hardlink_to(stage)
    stage.unlink()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--rows", type=Path, required=True)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--sample", type=int)
    args = cli.parse_args()
    build(args.rows, args.output, args.sample)
