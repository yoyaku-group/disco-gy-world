"""One genre in one year, narrowed by country and format: the page of the years.

The catalogue holds a table for it (packages/pipeline/world_archive.py, facets()). One built
before January 2027 has none: the page then shows no such choice."""

import json
from typing import Literal

Format = Literal["vinyl", "shellac", "cd", "cassette", "file", "other"]
Sort = Literal["newest", "wanted", "best"]


def known(db) -> bool:
    return bool(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='facet'").fetchone())


def _id(db, kind: str, name: str) -> int:
    row = db.execute("SELECT id FROM facet_name WHERE kind=? AND name=?", (kind, name)).fetchone()
    return row[0] if row else -1  # found nowhere


def count(db, genre: str, year: int, sold: list[int]) -> dict:
    """[country, format, pressings, pressings with a video], the largest first; and how many are on sale."""
    if not known(db):
        return {"counts": [], "available": 0}
    names = dict(db.execute("SELECT id,name FROM facet_name WHERE kind<>'genre'").fetchall())
    at = (_id(db, "genre", genre), year)
    rows = db.execute("SELECT country,format,COUNT(*),SUM(playable) FROM facet WHERE genre=? AND year=? "
                      "GROUP BY 1,2 ORDER BY 3 DESC,1,2", at).fetchall()
    available = db.execute("SELECT COUNT(*) FROM facet WHERE genre=? AND year=? "
                           "AND release IN (SELECT value FROM json_each(?))", (*at, json.dumps(sold))).fetchone()[0]
    return {"counts": [[names.get(country, ""), names[form], n, heard] for country, form, n, heard in rows],
            "available": available}


def heard(db, row: dict) -> dict:
    """A pressing without a video gets those of another pressing of the same record."""
    if row["master"] and not row["videos"]:
        other = db.execute("SELECT videos FROM edition WHERE master=? AND videos<>'' ORDER BY LENGTH(videos) DESC LIMIT 1",
                           (row["master"],)).fetchone()
        row["videos"] = other[0] if other else ""
    return row


def page(db, genre: str, year: int, *, country: str | None, form: str | None, sort: Sort,
         playable_or: list[int] | None, among: list[int] | None, cursor: str | None, limit: int,
         silent: list[int] | None = None):
    """The editions of a page, and the cursor of the next one.

    wanted: the most wanted record first, one pressing of each. All pressings of a record share one
    place, so no record comes twice. newest: every pressing. A pressing without a video of its own
    gets those of another pressing of the same record: it is the music that one wants to hear."""
    after = int(cursor.split("-")[1]) if cursor else None
    clauses, params = ["genre=?", "year=?"], [_id(db, "genre", genre), year]
    for column, name in (("country", country), ("format", form)):
        if name:
            clauses.append(column + "=?")
            params.append(_id(db, column, name))
    if playable_or is not None:
        clauses.append("(playable=1 OR release IN (SELECT value FROM json_each(?)))")
        params.append(json.dumps(playable_or))
    if silent:
        clauses.append("release NOT IN (SELECT value FROM json_each(?))")
        params.append(json.dumps(silent))
    if among is not None:
        clauses.append("release IN (SELECT value FROM json_each(?))")
        params.append(json.dumps(among))
    if after is not None:
        clauses.append("place>?" if sort == "wanted" else "release<?")
        params.append(after)
    where = " AND ".join(clauses)
    sql = (f"SELECT MIN(release) AS release,place AS key FROM facet WHERE {where} GROUP BY place ORDER BY place LIMIT ?"
           if sort == "wanted" else
           f"SELECT release,release AS key FROM facet WHERE {where} ORDER BY release DESC LIMIT ?")
    found = db.execute(sql, [*params, limit + 1]).fetchall()
    rows = [heard(db, dict(db.execute("SELECT * FROM edition WHERE id=?", (row["release"],)).fetchone()))
            for row in found[:limit]]
    return rows, f"{year}-{found[limit - 1]['key']}" if len(found) > limit else None
