"""
Orchestrator: runs all pipeline steps and builds unified SQLite database.

Usage: python3 build_db.py [--sample N] [--skip-similarity]
"""
import argparse
import json
import sqlite3
import sys
from pathlib import Path

# Ensure sibling modules (style_cooccurrence, etc.) are importable
sys.path.insert(0, str(Path(__file__).parent))

DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"
DB_PATH = DATA_DIR / "discoworld.db"


def create_db(db_path: Path | None = None) -> sqlite3.Connection:
    """Create database and apply schema."""
    path = db_path or DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    schema_path = Path(__file__).parent / "db_schema.sql"
    with open(schema_path) as f:
        conn.executescript(f.read())
    conn.commit()
    return conn


def stamp_carried_by_catno(conn: sqlite3.Connection) -> int:
    """Mark corpus releases we carry, matching on catalogue number.

    The Discogs release id is a *pressing* id. The same record exists under many
    of them, so a shop product and a corpus entry for the same music almost
    never share one unless they were sourced identically. Measured 2026-08-11:
    joining the shop's 10,178 catalogue numbers to the corpus by release id
    matched **618**; joining by normalized catalogue number matched **7,545**.
    Twelve times the coverage, for the same question — "do we have this record".

    That is the whole reason the YOYAKU bridge felt empty. It was not missing
    code; it was joined on the wrong key.

    A catalogue number is only usable as a key when it looks like one: at least
    four characters, and at least one digit. The digit is what matters, and it
    was learnt the expensive way — the first run of this pass matched 80,118
    releases, and 73,826 of them came from a single "catalogue number": the
    literal string `none`, which both sides use as a placeholder for "unknown".
    It is four characters long, so a length guard alone waved it through and
    marked 8% of the corpus as being on our shelves.

    Requiring a digit kills that whole class — `none`, `na`, `unknown`,
    `various` — without a list of sentinels to keep up to date. Applied to both
    sides, because a placeholder is just as wrong on the corpus side.

    A label check was measured as the stricter alternative and rejected: it
    keeps only 10,012 of 16,344 rows, and essentially all of those are the
    shop's own. Label names do not agree between the shop's taxonomy and
    Discogs (the very problem rules/82 exists for), so the check does not
    remove wrong matches — it removes right ones.

    What survives is imprecise in one bounded way: a generic number like CD001
    is used by more than one label, and matches up to 87 releases. For a hint
    that reads "we may have this record", pointing at the shop page that
    settles it, that is a fair trade. Rows already stamped by release id are
    left alone — that match is exact and strictly stronger.
    """

    def normalize(catno: str) -> str:
        return "".join(ch for ch in (catno or "").upper() if ch.isalnum())

    def usable(key: str) -> bool:
        # Four characters, at least one digit, at least one letter. The letter
        # is the label prefix — AI07, BSR030, CMR008 — and it is what makes a
        # catalogue number identify anything. Bare numbers do not: "4117" and
        # "01209" matched 1940s 78rpm discs to modern shop products, and 43 of
        # the shop's 10,082 usable numbers are purely numeric, so the rule
        # costs 0.4% of the catalogue to remove that entire class.
        return (
            len(key) >= 4
            and any(ch.isdigit() for ch in key)
            and any(ch.isalpha() for ch in key)
        )

    shop_by_catno: dict[str, tuple] = {}
    try:
        for r in stream_releases_from_shop():
            sku = r.get("sku")
            if not sku:
                continue
            key = normalize(sku)
            if usable(key):
                shop_by_catno.setdefault(key, (sku, r.get("shop_url")))
    except (ImportError, FileNotFoundError):
        return 0

    if not shop_by_catno:
        return 0

    updates = []
    for rid, catno in conn.execute(
        "SELECT id, catno FROM releases "
        "WHERE shop_url IS NULL AND catno IS NOT NULL AND catno != ''"
    ):
        key = normalize(catno)
        if not usable(key):
            continue
        hit = shop_by_catno.get(key)
        if hit:
            updates.append((hit[0], hit[1], rid))

    conn.executemany("UPDATE releases SET sku = ?, shop_url = ? WHERE id = ?", updates)
    conn.commit()
    return len(updates)


def populate_cooccurrence(conn: sqlite3.Connection) -> None:
    """Load style co-occurrence matrix. Requires style_cooccurrence module."""
    from style_cooccurrence import build_cooccurrence

    matrix = build_cooccurrence()
    top_pairs = sorted(matrix.items(), key=lambda x: -x[1])[:2000]
    for (a, b), count in top_pairs:
        conn.execute(
            "INSERT OR REPLACE INTO style_cooccurrence VALUES (?, ?, ?)",
            (a, b, count),
        )
    conn.commit()
    print(f"Loaded {len(top_pairs)} style co-occurrence pairs")


def stream_releases_from_shop() -> "list[dict]":
    """Yield the YOYAKU catalogue, in the JSONL dump's shape, carrying sku + shop_url.

    Produced by `export_shop_catalogue.php` on the shop host; this reads the JSON
    artifact, so the build never depends on reaching a second machine.

    This is what makes "we have this record" a column instead of a per-render
    API call — and, more to the point, what makes it visible at all. Measured
    2026-08-11: of the shop's 10,236 discogs-identified products, only 618 were
    present in the Postgres corpus. Adding the catalogue as a source is the
    difference between a shop that is 6% visible in the world and one that is
    wholly visible.

    Most of these carry no year (the shop does not maintain one), so they will
    not appear on the timeline. They do appear in genre panels, in search, and
    under their label and artist — which is where someone would meet them.
    """
    for directory in (DATA_DIR, Path(__file__).resolve().parent.parent / "web" / "public" / "data"):
        path = directory / "shop_catalogue.json"
        if not path.exists():
            continue
        with open(path) as fh:
            payload = json.load(fh)
        for r in payload.get("releases") or []:
            record = {
                "id": r.get("discogs_id"),
                "title": r.get("title") or "",
                "artists": [{"name": r["artist"]}] if r.get("artist") else [{}],
                "country": r.get("country"),
                "year": r.get("year") or 0,
                "styles": r.get("styles") or [],
                "videos": [],
                "sku": r.get("sku"),
                "shop_url": r.get("shop_url"),
            }
            if r.get("label"):
                record["labels"] = [{"name": r["label"], "catno": r.get("sku") or ""}]
            yield record
        return
    raise FileNotFoundError("shop_catalogue.json not found")


def populate_releases(
    conn: sqlite3.Connection,
    sample_size: int | None = None,
    source: str = "jsonl",
) -> None:
    """Load releases into the database from `source`.

    One insert path and one schema, whatever the source:

    - `jsonl`    — the Discogs monthly dump streamed by style_cooccurrence.
                   The original source; absent from every host we deploy to.
    - `postgres` — the `mcp` corpus (masters), see pipeline/postgres_source.py.
    - `shop`     — the YOYAKU catalogue (export_shop_catalogue.php).

    Each yields the same dict shape, so nothing below changes.
    """
    from itertools import islice

    if source == "postgres":
        from postgres_source import stream_releases_from_postgres

        releases = stream_releases_from_postgres(limit=sample_size)
    elif source == "shop":
        releases = stream_releases_from_shop()
        if sample_size:
            releases = islice(releases, sample_size)
    else:
        from style_cooccurrence import stream_releases

        releases = stream_releases()
        if sample_size:
            releases = islice(releases, sample_size)

    _COLUMNS = (
        "(discogs_id, title, artist, label, catno, country, year, format, styles, "
        "youtube_url, sku, shop_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    if source == "shop":
        # The shop runs last and must not lose to rows already present: 618 of
        # its records also came from Postgres, richer (year, YouTube). Plain
        # INSERT OR IGNORE would drop the shop row entirely and leave exactly
        # those releases — the ones both in the world and on the shelf —
        # unmarked. So new records insert, and existing ones only get stamped
        # with the two columns the shop owns.
        insert_sql = (
            "INSERT INTO releases " + _COLUMNS +
            " ON CONFLICT(discogs_id) DO UPDATE SET "
            "sku = excluded.sku, shop_url = excluded.shop_url"
        )
    else:
        insert_sql = "INSERT OR IGNORE INTO releases " + _COLUMNS

    batch = []
    for i, r in enumerate(releases):
        videos = r.get("videos", [])
        youtube = next(
            (v["uri"] for v in videos if "youtube" in v.get("uri", "")), None
        )
        batch.append((
            r.get("id"),
            r.get("title", ""),
            r.get("artists", [{}])[0].get("name", ""),
            r.get("labels", [{}])[0].get("name", ""),
            r.get("labels", [{}])[0].get("catno", ""),
            r.get("country", ""),
            r.get("year", 0),
            r.get("formats", [{}])[0].get("name", ""),
            json.dumps(r.get("styles", [])),
            youtube,
            r.get("sku"),
            r.get("shop_url"),
        ))
        if len(batch) >= 10000:
            conn.executemany(insert_sql, batch)
            conn.commit()
            batch = []
            if (i + 1) % 100000 == 0:
                print(f"  ... {i + 1:,} releases loaded")

    if batch:
        conn.executemany(insert_sql, batch)
        conn.commit()

    total = conn.execute("SELECT COUNT(*) FROM releases").fetchone()[0]
    print(f"Loaded {total:,} releases")


def main():
    parser = argparse.ArgumentParser(description="Build DiscoWorld unified database")
    parser.add_argument("--sample", type=int, help="Limit releases to N for testing")
    parser.add_argument(
        "--skip-similarity", action="store_true", help="Skip similarity index (slow)"
    )
    parser.add_argument("--db-path", type=str, help="Custom database path")
    parser.add_argument(
        "--source",
        choices=["jsonl", "postgres", "shop"],
        default="jsonl",
        help="Where releases come from (default: jsonl, the Discogs dump)",
    )
    args = parser.parse_args()

    db_path = Path(args.db_path) if args.db_path else DB_PATH
    print(f"Building DiscoWorld database at {db_path}")

    conn = create_db(db_path)

    # Phase 1: co-occurrence (requires style_cooccurrence.py + JSONL data)
    try:
        populate_cooccurrence(conn)
    except (ImportError, FileNotFoundError) as e:
        print(f"Skipping co-occurrence: {e}")

    # Phase 2: releases (JSONL dump, or the mcp Postgres corpus)
    try:
        populate_releases(conn, sample_size=args.sample, source=args.source)
    except (ImportError, FileNotFoundError) as e:
        print(f"Skipping releases: {e}")

    # Phase 3: the YOYAKU catalogue, last so that it stamps sku/shop_url onto
    # rows the richer sources already placed (see the upsert in populate_releases).
    if args.source != "shop":
        try:
            populate_releases(conn, source="shop")
            # Two numbers, because one of them flatters. Every shop row carries a
            # shop_url by construction, so a bare count of them says nothing
            # about the bridge. What matters is how many releases that came from
            # *elsewhere* turned out to be records we sell.
            marked = conn.execute(
                "SELECT COUNT(*) FROM releases WHERE shop_url IS NOT NULL"
            ).fetchone()[0]
            by_catno = stamp_carried_by_catno(conn)
            print(
                f"Carried by YOYAKU: {marked:,} rows carry a shop link "
                f"(mostly the catalogue's own), +{by_catno:,} corpus releases "
                f"matched by catalogue number"
            )
        except (ImportError, FileNotFoundError) as e:
            print(f"Skipping shop merge: {e}")

    # Phase 4: similarity index (requires scikit-learn + releases)
    if not args.skip_similarity:
        try:
            from similarity_index import build_and_store_neighbors

            print("Building similarity index... (this may take a while)")
            build_and_store_neighbors(conn)
        except (ImportError, FileNotFoundError) as e:
            print(f"Skipping similarity index: {e}")

    conn.close()
    if db_path.exists():
        size_mb = db_path.stat().st_size / 1024 / 1024
        print(f"Done! Database: {size_mb:.1f} MB")


if __name__ == "__main__":
    main()
