"""The order of a search in the archive: the record asked for first, and the best known of them.

The index of words only knows which editions hold the words. The first POOL of them, the oldest
entries of the archive, where the records everybody files are, are weighed here; the others follow in
the order of their number. Each record comes once, with the pressing that answers best, then all the
other pressings."""

import re
import unicodedata
from math import log2

from .facets import heard

POOL = 3000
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
        points += 100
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


def page(db, clauses: list[str], params: list, asked: str, cursor: str | None, limit: int):
    """The editions of a page, and the cursor of the next one. `clauses` hold the words and the filters."""
    kind, at = map(int, cursor.split("-")) if cursor else (RANKED, 0)
    source = f"FROM words CROSS JOIN edition e ON e.id=words.rowid WHERE {' AND '.join(clauses)}"
    if kind == RANKED:
        pool = db.execute("SELECT e.id,e.master,e.year,e.artist,e.title,e.label,e.catno,e.videos<>'' AS played "
                          f"{source} ORDER BY words.rowid LIMIT ?", [*params, POOL]).fetchall()
        numbers = order(pool, asked)[at:at + limit]
        found = [dict(db.execute("SELECT * FROM edition WHERE id=?", (number,)).fetchone()) for number in numbers]
        rows = [heard(db, row) for row in found]
        if at + limit < len(pool):
            return rows, f"{RANKED}-{at + limit}"
        return rows, f"{AFTER}-{pool[-1]['id']}" if len(pool) == POOL else None
    rows = db.execute(f"SELECT e.* {source} AND words.rowid>? ORDER BY words.rowid LIMIT ?",
                      [*params, at, limit + 1]).fetchall()
    return [heard(db, dict(row)) for row in rows[:limit]], f"{AFTER}-{rows[limit - 1]['id']}" if len(rows) > limit else None
