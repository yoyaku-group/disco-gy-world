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


def holding(words: str, filters: list[tuple[str, list]], past: int | None, way: str):
    """The editions `e` that hold the words and pass the filters, in the order of their number: SQL, parameters.

    The words, a genre and some years each have an index. Crossing them opens no edition, and a common
    word is on hundreds of thousands. LIMIT -1 keeps the order of the numbers for what is joined."""
    sql, params = "SELECT rowid AS number FROM words WHERE words MATCH ?", [words]
    if past is not None:
        sql += " AND rowid" + (">?" if way == "ASC" else "<?")
        params.append(past)
    for query, values in filters:
        sql += " INTERSECT " + query
        params += values
    return f"({sql} ORDER BY 1 {way} LIMIT -1) w CROSS JOIN edition e ON e.id=w.number", params


def search(db, words: str, filters: list[tuple[str, list]], where: str, params: list, asked: str, sort: str,
           cursor: str | None, limit: int):
    """The editions of a page, and the cursor of the next one. `where` is a condition on the editions themselves."""
    def read(columns, past, way, most):
        source, known = holding(words, filters, past, way)
        return db.execute(f"SELECT {columns} FROM {source} WHERE {where} LIMIT ?", [*known, *params, most]).fetchall()

    kind, at = map(int, cursor.split("-")) if cursor else (RANKED, 0)
    if sort == "best" and kind == RANKED:
        pool = read("e.id,e.master,e.year,e.artist,e.title,e.label,e.catno,e.videos<>'' AS played", None, "ASC", POOL)
        numbers = order(pool, asked)[at:at + limit]
        rows = [db.execute("SELECT * FROM edition WHERE id=?", (number,)).fetchone() for number in numbers]
        if at + limit < len(pool):
            more = f"{RANKED}-{at + limit}"
        else:
            more = f"{AFTER}-{pool[-1]['id']}" if len(pool) == POOL else None
    else:
        best = sort == "best"
        rows = read("e.*", at if cursor else None, "ASC" if best else "DESC", limit + 1)
        last = rows[limit - 1] if len(rows) > limit else None
        more = last and f"{AFTER if best else last['year']}-{last['id']}"
    return [heard(db, dict(row)) for row in rows[:limit]], more
