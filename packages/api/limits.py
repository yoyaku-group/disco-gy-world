"""How often one visitor may ask for what costs something, and how much runs at once.

Counted in memory, per process: run the API with one worker, or divide.

A visitor is an address, and many people can share one: a club's wifi, or a mobile network
without IPv6. The limits leave room for sixty of them at the busiest minute of a visit,
when it opens a few places and searches a word or two: ten "search" calls.
"""

import ipaddress
import math
import time
from collections import Counter, OrderedDict, deque
from contextlib import contextmanager
from dataclasses import dataclass
from threading import BoundedSemaphore, Lock

from fastapi import HTTPException, Request


@dataclass(frozen=True)
class Limit:
    calls: int
    seconds: float


LIMITS = {
    "search": Limit(600, 60),
    "catalogue": Limit(120, 60),
    # Separate from archive filtering. A single grid can expose many scans.
    "edition_scans": Limit(480, 60),
    # A wall of records shows fifty at once, and the years go by quickly under a thumb.
    "pictures": Limit(1200, 60),
    # Questions that no index of the release table answers. The site sends whole
    # names; an index holds seven in eight of them.
    "whole_table": Limit(20, 60),
    # These also cost calls to Discogs: discogs_client counts them, for each
    # visitor and for the whole site.
    "sign_in": Limit(5, 60),
    "sign_in_answer": Limit(10, 60),
}


def _now() -> float:
    return time.monotonic()


class SlidingWindow:
    """Counts calls per (limit, visitor); forgets the least recent visitors first."""

    def __init__(self, max_keys: int = 20_000):
        self._max_keys = max_keys
        self._calls: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()
        self._lock = Lock()

    def __len__(self) -> int:
        return len(self._calls)

    def clear(self) -> None:
        with self._lock:
            self._calls.clear()

    def take(self, name: str, visitor: str) -> float:
        """Count one call. Returns 0, or the seconds to wait when it is one too many."""
        limit, now = LIMITS[name], _now()
        with self._lock:
            calls = self._calls.setdefault((name, visitor), deque())
            self._calls.move_to_end((name, visitor))
            while calls and calls[0] <= now - limit.seconds:
                calls.popleft()
            if len(calls) >= limit.calls:
                return calls[0] + limit.seconds - now
            calls.append(now)
            while len(self._calls) > self._max_keys:
                self._calls.popitem(last=False)
            return 0


_window = SlidingWindow()


def reset() -> None:
    """Forget every count, the Discogs allowance included."""
    from . import discogs_client

    _window.clear()
    discogs_client.allowance.clear()


def visitor_address(request: Request) -> str:
    """The visitor's address, as our own proxy gives it in X-Real-IP.

    The header counts only when the caller is this machine. uvicorn may already
    have replaced the caller by an address from X-Forwarded-For, which can be a
    shared proxy; it does so only for a caller on this machine, and then sets
    port 0, which no real connection has. Calls of our proxy without a usable
    header share one count.
    """
    caller, port = request.client or ("", None)
    if caller == "127.0.0.1" or port == 0:
        caller = request.headers.get("x-real-ip", "").strip()
    try:
        address = ipaddress.ip_address(caller)
    except ValueError:
        return "unknown"
    if address.version == 6:
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        # One home or phone holds a whole /64.
        return str(ipaddress.ip_network((address, 64), strict=False))
    return str(address)


def too_many(wait: float) -> HTTPException:
    return HTTPException(
        429, "Too many requests. Please try again in a moment.",
        headers={"Retry-After": str(max(1, math.ceil(wait))), "Cache-Control": "no-store"},
    )


def count(name: str, visitor: str) -> None:
    if wait := _window.take(name, visitor):
        raise too_many(wait)


def limited(name: str):
    """Route dependency: count the call against this visitor's address."""

    def check(request: Request) -> None:
        count(name, visitor_address(request))

    return check


# ---------------------------------------------------------------------------
# How much runs at the same time, all visitors together
# ---------------------------------------------------------------------------


def _busy() -> HTTPException:
    return HTTPException(
        503, "The site is busy. Please try again in a moment.",
        headers={"Retry-After": "2", "Cache-Control": "no-store"},
    )


class Turns:
    """Lets a few callers work at the same time and a few more wait for their turn.

    The next ones are sent away at once: whoever waits holds one of the threads that
    all routes share. `each` is how many places one visitor can hold. One person can
    be two visitors, a line often has an IPv4 and an IPv6 address: only several times
    more places than `each` leave some for the others.
    """

    def __init__(self, working: int, waiting: int, each: int, patience: float = 3):
        self._places = working + waiting
        self._each = each
        self._held: Counter[str] = Counter()
        self._lock = Lock()
        self._work = BoundedSemaphore(working)
        self._patience = patience

    @contextmanager
    def turn(self, visitor: str):
        with self._lock:
            if self._held[visitor] >= self._each or self._held.total() >= self._places:
                raise _busy()
            self._held[visitor] += 1
        try:
            if not self._work.acquire(timeout=self._patience):
                raise _busy()
            try:
                yield
            finally:
                self._work.release()
        finally:
            with self._lock:
                self._held[visitor] -= 1
                if not self._held[visitor]:
                    del self._held[visitor]


# An exact name takes milliseconds, except the few that thousands of releases
# carry; reading the whole release table takes up to a second, and the site hardly
# ever does. Five visitors who take all they may leave room for another one to
# search and to open an artist or a label. Four places each: of sixty people behind one
# address, several search at the same moment.
TURNS = {
    "search": Turns(working=1, waiting=23, each=4),
    "catalogue": Turns(working=4, waiting=20, each=4),
    # Match the local scan adapter and leave the other thread budgets intact.
    "edition_scans": Turns(working=8, waiting=16, each=12, patience=5),
    "whole_table": Turns(working=2, waiting=4, each=2),
    # Only the pictures that are not kept yet: they come from elsewhere, half a second each.
    # A wall asks for 48 at once: the page asks again for the ones sent away.
    "pictures": Turns(working=20, waiting=40, each=30, patience=12),
}
# Threads of the server, set when it starts. The routes that need no place keep sixteen.
THREADS = 16 + sum(turns._places for turns in TURNS.values())


def turn(name: str, request: Request):
    """Context manager around the work itself."""
    return TURNS[name].turn(visitor_address(request))
