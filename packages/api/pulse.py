"""How often a few things happen on the site: one total per event and per day.

    python -m packages.api.pulse        prints the totals

Nothing about the visitor is stored: no address, no identifier, no cookie. The
address serves only to limit how often one visitor counts, in memory, for a
minute at most. Days are UTC. `PULSE_DB` changes the place of the file.

Events are added up in memory and written every few seconds, and when the API
stops. A crash loses those seconds; what a busy or full disk refuses is tried again.
"""

import asyncio
import ipaddress
import json
import logging
import os
import sqlite3
import threading
import time
from collections import Counter
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Request, Response

logger = logging.getLogger(__name__)

EVENTS = ("genre_open", "record_open", "listen", "basket_add", "handoff", "handoff_refused")
# Per address: sixty people behind one, a club's wifi or a mobile network, each count
# fourteen events in the first minute of a visit.
PER_MINUTE = 900
WRITE_EVERY = 5  # seconds
_MOST_BYTES = 256
# data/processed/ survives a redeploy and is already left out of git.
_DEFAULT_DB = Path(__file__).resolve().parent.parent.parent / "data" / "processed" / "pulse.db"


def _db_path() -> Path:
    return Path(os.environ.get("PULSE_DB") or _DEFAULT_DB)


_waiting: Counter = Counter()      # (day, event) -> not written yet
_waiting_lock = threading.Lock()   # held for an instant, never while writing
_write_lock = threading.Lock()     # one writer at a time
_disk_ok = True


def add(event: str) -> None:
    day = datetime.now(timezone.utc).date().isoformat()
    with _waiting_lock:
        _waiting[day, event] += 1


def save() -> None:
    """Write what is waiting. What cannot be written now waits for the next time."""
    global _disk_ok
    with _write_lock:
        with _waiting_lock:
            rows = dict(_waiting)
            _waiting.clear()
        if not rows:
            return
        try:
            _write(rows)
            _disk_ok = True
        except (OSError, sqlite3.Error) as exc:
            with _waiting_lock:
                _waiting.update(rows)
            if _disk_ok:  # once per outage
                logger.warning("pulse: not written yet (%s)", type(exc).__name__)
            _disk_ok = False


def _write(rows: dict) -> None:
    path = _db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=5)) as db, db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS pulse (day TEXT NOT NULL, event TEXT NOT NULL, "
            "total INTEGER NOT NULL, PRIMARY KEY (day, event))"
        )
        db.executemany(
            "INSERT INTO pulse VALUES (?, ?, ?) "
            "ON CONFLICT (day, event) DO UPDATE SET total = total + excluded.total",
            [(day, event, n) for (day, event), n in rows.items()],
        )


def totals() -> list:
    """(day, event, total), latest day first."""
    path = _db_path()
    if not path.exists():
        return []
    with closing(sqlite3.connect(path, timeout=5)) as db:
        return db.execute("SELECT day, event, total FROM pulse ORDER BY day DESC, event").fetchall()


# ---------------------------------------------------------------------------
# One visitor cannot count without end
# ---------------------------------------------------------------------------

_minute = 0
_calls: dict = {}


def _visitor(request: Request) -> str:
    """The address our own proxy gives, else the caller's. A /64 is one IPv6 visitor."""
    host, port = request.client or ("", None)
    if host == "127.0.0.1" or port == 0:  # port 0: uvicorn already replaced the proxy
        host = request.headers.get("x-real-ip", "").strip() or host
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return "unknown"
    if address.version == 6:
        return str(ipaddress.ip_network((address, 64), strict=False))
    return str(address)


def _too_many(visitor: str) -> bool:
    global _minute
    minute = int(time.monotonic() // 60)
    if minute != _minute:
        _minute = minute
        _calls.clear()
    _calls[visitor] = _calls.get(visitor, 0) + 1
    return _calls[visitor] > PER_MINUTE


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------


@asynccontextmanager
async def _lifespan(_app):
    """Runs with the API: write regularly, and once more at the end."""
    stopping = asyncio.Event()

    async def write_regularly():
        while not stopping.is_set():
            try:
                await asyncio.wait_for(stopping.wait(), WRITE_EVERY)
            except TimeoutError:
                pass
            await asyncio.to_thread(save)

    writer = asyncio.create_task(write_regularly())
    try:
        yield
    finally:
        stopping.set()
        await writer


router = APIRouter(tags=["pulse"], lifespan=_lifespan)


async def _event(request: Request) -> str | None:
    """The event sent, whatever content type sendBeacon() gave it; None if it is not ours."""
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > _MOST_BYTES:
            return None
    try:
        data = json.loads(body)
    except ValueError:
        return None
    event = data.get("event") if isinstance(data, dict) else None
    return event if isinstance(event, str) and event in EVENTS else None


@router.post("/api/pulse", status_code=204)
async def pulse(request: Request):
    """Count one event: {"event": "listen"}."""
    if _too_many(_visitor(request)):
        return Response(status_code=429, headers={"Retry-After": "60"})
    if request.headers.get("sec-fetch-site", "same-origin") != "same-origin":
        return Response(status_code=403)
    event = await _event(request)
    if event is None:
        return Response(status_code=422)
    add(event)
    return Response(status_code=204)


def main() -> None:
    rows = totals()
    if not rows:
        print("Nothing counted yet.")
    for day, event, total in rows:
        print(f"{day}  {event:<16} {total:>8}")


if __name__ == "__main__":
    main()
