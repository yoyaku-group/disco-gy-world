"""Our copy of a visitor's Discogs collection and wantlist."""

from datetime import datetime, timedelta, timezone
from threading import Lock

from fastapi import HTTPException

from . import discogs_client
from .discogs_client import DiscogsError
from .limits import too_many
from .sessions import Visitor, connect_again
from .user_db import get_user_db

# The most recent thousand of each: a larger collection would spend the Discogs
# allowance of the whole site on one visitor.
COLLECTION_PAGES = 10
WANTLIST_PAGES = 5
KEEP_FOR = timedelta(hours=1)
PAUSE = timedelta(minutes=2)  # after a reading that failed

_reading: set[int] = set()  # accounts being read at this moment
_paused_until: dict[int, datetime] = {}
_lock = Lock()  # for these two, never held while Discogs answers


def _now() -> datetime:
    return datetime.now(timezone.utc)


def discogs_problem(error: DiscogsError) -> HTTPException:
    """What the visitor is told when Discogs refuses a call made in their name."""
    if error.status in (401, 403):
        return connect_again()
    if error.status == 404:
        return HTTPException(404, "Release not found on Discogs.")
    if error.status == 429:
        return too_many(error.retry_after or 60)
    return HTTPException(502, "Discogs does not answer. Please try again later.")


# Columns of `users`: when our copy of each list was made.
_READ_AT = {"collection": "synced_at", "wantlist": "wants_synced_at"}


def _read_at(user_id: int) -> dict[str, datetime | None]:
    with get_user_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    moments = {}
    for source, column in _READ_AT.items():
        try:
            moment = datetime.fromisoformat(row[column])
        except (TypeError, ValueError):
            moment = None
        if moment and moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        moments[source] = moment
    return moments


def _is_recent(moment: datetime | None) -> bool:
    return moment is not None and _now() - moment < KEEP_FOR


def _rows(user_id: int, items: list[dict], source: str) -> list[tuple]:
    rows = []
    for item in items:
        basic = item.get("basic_information") or {}
        discogs_id = item.get("id") or basic.get("id")
        if isinstance(discogs_id, int):
            rows.append((user_id, basic.get("id") or discogs_id, discogs_id,
                         item.get("rating") or 0, item.get("date_added") or "", source))
    return rows


_INSERT = (
    "INSERT OR REPLACE INTO user_collection "
    "(user_id, release_id, discogs_release_id, rating, date_added, source) "
    "VALUES (?, ?, ?, ?, ?, ?)"
)


def _account_still_there(conn, user_id: int) -> None:
    """Take the write lock, and stop if the visitor deleted their data meanwhile."""
    conn.execute("BEGIN IMMEDIATE")
    if not conn.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone():
        raise HTTPException(401, "Please sign in.")


def read_from_discogs(visitor: Visitor) -> None:
    """Bring our copy up to date, unless it was done within the hour.

    One reading at a time per account, and none for a while after a failure. The
    other requests use the copy there is; without one, they are asked to come back.
    """
    read_at = _read_at(visitor.id)
    if all(_is_recent(moment) for moment in read_at.values()):
        return
    with _lock:
        wait = 5.0 if visitor.id in _reading else (
            _paused_until.get(visitor.id, _now()) - _now()
        ).total_seconds()
        if wait <= 0:
            _reading.add(visitor.id)
            _paused_until.pop(visitor.id, None)
    if wait <= 0:
        try:
            _read(visitor)
        finally:
            with _lock:
                _reading.discard(visitor.id)
    elif read_at["collection"] is None:
        raise too_many(wait)


def _read(visitor: Visitor) -> None:
    access = visitor.access()
    read_at = _read_at(visitor.id)  # another request may have finished meanwhile
    found: dict[str, list[dict]] = {}
    problem = None
    try:
        if not _is_recent(read_at["collection"]):
            found["collection"] = discogs_client.fetch_collection(
                visitor.username, access, COLLECTION_PAGES
            )
        # With the collection, or alone when it was refused the last time.
        if found or not _is_recent(read_at["wantlist"]):
            found["wantlist"] = discogs_client.fetch_wantlist(
                visitor.username, access, WANTLIST_PAGES
            )
    except DiscogsError as error:
        problem = error

    with get_user_db() as conn:
        _account_still_there(conn, visitor.id)
        for source, items in found.items():
            conn.execute(
                "DELETE FROM user_collection WHERE user_id = ? AND source = ?", (visitor.id, source)
            )
            conn.executemany(_INSERT, _rows(visitor.id, items, source))
            conn.execute(
                f"UPDATE users SET {_READ_AT[source]} = ? WHERE id = ?",
                (_now().isoformat(), visitor.id),
            )
        conn.commit()

    if problem is None:
        return
    if problem.status in (401, 403, 404):  # 404: their name on Discogs has changed
        raise connect_again()
    with _lock:
        _paused_until[visitor.id] = _now() + PAUSE
    if read_at["collection"] is None and not found:
        if problem.status == 429:
            raise too_many(PAUSE.total_seconds())
        raise discogs_problem(problem)


def records(user_id: int, source: str | None = None) -> list[dict]:
    """The visitor's records in our copy, most recently added first."""
    with get_user_db() as conn:
        rows = conn.execute(
            "SELECT discogs_release_id, rating, date_added, source FROM user_collection "
            "WHERE user_id = ? AND (? IS NULL OR source = ?) "
            "ORDER BY date_added DESC, discogs_release_id",
            (user_id, source, source),
        ).fetchall()
    return [dict(r) for r in rows]


def add_want(user_id: int, release_id: int) -> None:
    now = _now().isoformat()
    with get_user_db() as conn:
        _account_still_there(conn, user_id)
        conn.execute(_INSERT, (user_id, release_id, release_id, 0, now, "wantlist"))
        conn.commit()


def remove_want(user_id: int, release_id: int) -> None:
    with get_user_db() as conn:
        conn.execute(
            "DELETE FROM user_collection "
            "WHERE user_id = ? AND discogs_release_id = ? AND source = 'wantlist'",
            (user_id, release_id),
        )
        conn.commit()
