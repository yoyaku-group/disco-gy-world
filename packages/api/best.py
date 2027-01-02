"""The order of a search in the archive: the record asked for first, and the best known of them.

The index of words only knows which editions hold the words. The first POOL of them, the oldest
entries of the archive, where the records everybody files are, are weighed here; the others follow in
the order of their number. With a filter (a genre, some years), they are looked for among the first
SCANNED that hold the words: a common word is on hundreds of thousands. Each record comes once, with the pressing that answers best, then all the
other pressings."""

import re
import unicodedata
from math import log2

from .facets import heard

POOL = 3000
SCANNED = 20_000
RANKED, AFTER = 0, 1  # what a cursor counts: places in the weighed ones, or the last number seen


def fold(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text or "").casefold()
    return " ".join(re.findall(r"[^\W_]+", "".join(c for c in plain if not unicodedata.combining(c))))


def parts(text: str) -> list[str]:
    """ "A / B (Remix)" holds the names A and B. """
    return [p for p in (fold(part) for part in re.split(r"\s/\s", re.sub(r"\([^)]*\)", " ", text or ""))) if p]


def answer(row, asked: str) -> int:
    """How well one edition answers the words asked for."""
    words = set(asked.split())
    artists, titles = parts(row["artist"]), parts(row["title"])
    points = 0
    if fold(row["catno"]).replace(" ", "") == asked.replace(" ", ""):
        points += 100 if re.search(r"\d", asked) else 10  # "Love" is a word before it is a reference
    if asked in titles or asked == fold(row["title"]):
        points += 45  # a record that bears the name of its artist is no better an answer
    elif asked in artists:
        points += 40
    if asked == fold(row["label"]):
        points += 25
    # "new order blue monday": a name, and the whole of a title
    left = [words - set(name.split()) for name in artists if set(name.split()) <= words]
    if any(rest and rest == set(title.split()) for rest in left for title in titles):
        points += 90
    elif words <= set(fold(row["artist"] + " " + row["title"]).split()):
        points += 15
    return points


def order(rows, asked: str) -> list[int]:
    """The numbers of the editions, the best answer first, one of each record before the others."""
    asked = fold(asked)
    works = {}
    for row in rows:
        works.setdefault(row["master"] or -row["id"], []).append((answer(row, asked), row))
    heads, others = [], []
    for copies in works.values():
        copies.sort(key=lambda c: (-c[0], not c[1]["played"], c[1]["year"] or 9999, c[1]["id"]))
        fame = 8 * log2(len(copies)) + (6 if any(row["played"] for _, row in copies) else 0)
        for place, (points, row) in enumerate(copies):
            (others if place else heads).append((-points - fame, row["id"]))
    return [number for _, number in sorted(heads) + sorted(others)]


def stocked(rows, asked: str, sort: str, cursor: str | None, limit: int):
    """The same for the few records on sale, `rows`: reading them all is faster than asking the index of words."""
    words = set(fold(asked).split())
    rows = {row["id"]: dict(row) for row in rows
            if words <= set(fold(" ".join(row[c] or "" for c in ("title", "artist", "label", "catno", "styles"))).split())}
    at = int(cursor.split("-")[1]) if cursor else 0
    if sort == "best":
        numbers = order([{**row, "played": row["videos"] != ""} for row in rows.values()], asked)
        return [rows[n] for n in numbers[at:at + limit]], f"{RANKED}-{at + limit}" if len(numbers) > at + limit else None
    numbers = sorted((n for n in rows if not at or n < at), reverse=True)
    found = [rows[n] for n in numbers[:limit]]
    return found, f"{found[-1]['year']}-{found[-1]['id']}" if len(numbers) > limit else None


def page(db, match: str, clauses: list[str], params: list, asked: str, cursor: str | None, limit: int):
    """The editions of a page, and the cursor of the next one. `match` are the words, `clauses` the filters."""
    kind, at = map(int, cursor.split("-")) if cursor else (RANKED, 0)
    where = " AND ".join(clauses)
    if kind == RANKED:
        pool = db.execute("SELECT e.id,e.master,e.year,e.artist,e.title,e.label,e.catno,e.videos<>'' AS played "
                          "FROM (SELECT rowid AS number FROM words WHERE words MATCH ? ORDER BY rowid LIMIT ?) w "
                          f"CROSS JOIN edition e ON e.id=w.number WHERE {where} LIMIT ?",
                          [match, SCANNED, *params, POOL]).fetchall()
        # Where the weighed ones end: at the last one of a full pool, or at the last number looked at.
        last = pool[-1]["id"] if len(pool) == POOL else None
        if last is None:
            row = db.execute("SELECT rowid FROM words WHERE words MATCH ? ORDER BY rowid LIMIT 1 OFFSET ?",
                             (match, SCANNED - 1)).fetchone()
            last = row and row[0]
        numbers = order(pool, asked)[at:at + limit]
        found = [dict(db.execute("SELECT * FROM edition WHERE id=?", (number,)).fetchone()) for number in numbers]
        rows = [heard(db, row) for row in found]
        if at + limit < len(pool):
            return rows, f"{RANKED}-{at + limit}"
        if last is None or len(rows) >= limit:
            return rows, f"{AFTER}-{last}" if last is not None else None
        others, more = after(db, match, where, params, last, limit - len(rows))
        return rows + others, more
    return after(db, match, where, params, at, limit)


def after(db, match: str, where: str, params: list, at: int, limit: int):
    """The editions that follow the weighed ones, by their number."""
    rows = db.execute("SELECT e.* FROM words CROSS JOIN edition e ON e.id=words.rowid "
                      f"WHERE words MATCH ? AND words.rowid>? AND {where} ORDER BY words.rowid LIMIT ?",
                      [match, at, *params, limit + 1]).fetchall()
    return [heard(db, dict(row)) for row in rows[:limit]], f"{AFTER}-{rows[limit - 1]['id']}" if len(rows) > limit else None
