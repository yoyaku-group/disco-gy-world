"""Audio excerpts of a record, from the shop's public player route."""

import asyncio
import re
import time
from collections import deque
from collections.abc import Callable, Coroutine
from typing import NamedTuple
from urllib.parse import quote, urlsplit

from .catalogue import MAX_PAGES, PER_PAGE
from .config import ShopSettings
from .records import BROKEN, plain_text
from .upstream import Breaker, NotPublished, ShopHTTP, ShopUnreachable

PATH = "/wp-json/yoyaku/v1/audio/tracks/"
MAX_TRACKS = 20
# The largest catalogue: while an answer is remembered, its record costs no call.
MAX_REMEMBERED = MAX_PAGES * PER_PAGE
# A question waits at most WAIT for a turn, then the shop has CALL to answer.
WAIT = 4.0
CALL = 4.0
PARALLEL = 2
PER_VISITOR = 2  # questions under way; the visitor's next ones wait behind these
# The shop's route takes these references for sure. To another one it may answer 404.
_TAKEN = re.compile(r"[A-Za-z0-9_-]{2,32}")


def _seconds(value: object) -> int | None:
    """The shop writes "7:53", "1:02:03", a number of seconds, or nothing."""
    if type(value) in (int, float) and 0 < value < 86400:
        return int(value)
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,3}(:[0-5]?[0-9]){0,2}", value):
        total = 0
        for part in value.split(":"):
            total = total * 60 + int(part)
        return total or None
    return None


def _audio_url(value: object, hosts: frozenset) -> str | None:
    """An https address on an allowed host, or None."""
    if not isinstance(value, str) or len(value) > 1000 or re.search(r"[\s\\]", value):
        return None
    if BROKEN.search(value):
        return None
    try:
        parts = urlsplit(value)
        if parts.scheme != "https" or parts.username or parts.port not in (None, 443):
            return None
    except ValueError:
        return None
    host = parts.hostname or ""
    if host not in hosts:
        # Some records name the storage behind the CDN: same file, same path.
        host = host.replace(".digitaloceanspaces.com", ".cdn.digitaloceanspaces.com")
        if host not in hosts:
            return None
    return parts._replace(netloc=host).geturl()


def read_tracks(data: dict, hosts: frozenset) -> list:
    """The usable excerpts. No list at all is an error of the shop, not "no excerpt"."""
    rows = data.get("tracks")
    if not isinstance(rows, list):
        raise ShopUnreachable("unexpected answer")
    tracks = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        url = _audio_url(row.get("preview_url"), hosts)
        if url:
            name = plain_text(row.get("title")).lstrip("–—- ")
            title = f"{plain_text(row.get('position'))} {name}".strip()
            tracks.append(
                {"title": title or "Untitled", "url": url, "duration": _seconds(row.get("duration"))}
            )
    return tracks[:MAX_TRACKS]


class _Question(NamedTuple):
    visitor: str | None  # who asked first; None: the site itself
    answer: asyncio.Task


class Tracks:
    def __init__(self, http: ShopHTTP, settings: ShopSettings, hear: Callable[[str, bool], None]):
        self._http = http
        self._settings = settings
        self._hear = hear  # told each answer of the shop: (sku, is there something to play)
        self._breaker = Breaker("audio", settings)
        self._known: dict[str, tuple] = {}  # sku -> (expires, tracks), oldest first
        self._running: dict[str, _Question] = {}
        self._calls: deque = deque()  # (when, for which visitor), last minute
        self._waiting: list[str] = []  # the visitor of each question without a turn yet
        self._turn = asyncio.Semaphore(PARALLEL)

    @property
    def busy(self) -> bool:
        """Is a question under way?"""
        return bool(self._running)

    @property
    def paused(self) -> bool:
        """Has the shop failed too often to be asked now?"""
        return self._breaker.is_open

    def remembers(self, sku: str) -> bool:
        """Would a visitor hear this record without a question to the shop?"""
        expires, tracks = self._known.get(sku, (0.0, None))
        return bool(tracks) and time.monotonic() < expires

    async def ahead(self, sku: str) -> list:
        """The same answer, asked by the site itself for the visitors to come.

        It takes no turn of theirs, and one who asks for this record meanwhile shares it.
        """
        self._check(None)
        return await asyncio.shield(self._start(sku, None, self._call(sku, None)))

    async def of(self, sku: str, visitor: str) -> list:
        """The excerpts, or ShopUnreachable: within WAIT + CALL in any case."""
        try:
            async with asyncio.timeout(WAIT + CALL):
                return await self._answer(sku, visitor)
        except TimeoutError:
            raise ShopUnreachable("too many questions") from None

    async def _answer(self, sku: str, visitor: str) -> list:
        """From memory, or from the shop once this visitor has a place."""
        gives_up = time.monotonic() + WAIT
        while True:
            expires, tracks = self._known.get(sku, (0.0, None))
            if tracks is not None and time.monotonic() < expires:
                return tracks
            if sku not in self._running:
                self._check(visitor)
                mine = [q.answer for q in self._running.values() if q.visitor == visitor]
                if len(mine) >= PER_VISITOR:
                    # Not in the queue yet: nobody else waits behind this question.
                    answered, _ = await asyncio.wait(
                        mine, timeout=gives_up - time.monotonic(),
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    if not answered:
                        raise ShopUnreachable("too many questions")
                    continue
                self._waiting.append(visitor)
                self._start(sku, visitor, self._fetch(sku, visitor))
            # shield: a visitor who leaves does not cancel the others' answer.
            return await asyncio.shield(self._running[sku].answer)

    def _start(self, sku: str, visitor: str | None, question: Coroutine) -> asyncio.Task:
        task = asyncio.create_task(question)
        task.add_done_callback(lambda t: self._finished(sku, t))
        self._running[sku] = _Question(visitor, task)
        return task

    def _finished(self, sku: str, task: asyncio.Task) -> None:
        self._running.pop(sku, None)
        if not task.cancelled():
            task.exception()  # read it even if every visitor has left

    def _check(self, visitor: str | None) -> None:
        """Refuse a new question during a pause, or over the calls of one minute."""
        now = time.monotonic()
        while self._calls and self._calls[0][0] < now - 60:
            self._calls.popleft()
        if self._breaker.is_open:
            raise ShopUnreachable("pause")
        asked = [who for _, who in self._calls] + self._waiting
        if (
            len(asked) >= self._settings.tracks_per_minute
            or asked.count(visitor) >= self._settings.tracks_per_visitor
        ):
            raise ShopUnreachable("too many questions")

    async def _fetch(self, sku: str, visitor: str) -> list:
        """The answer of the shop, once a turn is free."""
        try:
            async with asyncio.timeout(WAIT):
                await self._turn.acquire()
        except TimeoutError:
            # A crowd, not a failure of the shop: the breaker does not hear of it.
            raise ShopUnreachable("too many questions") from None
        finally:
            self._waiting.remove(visitor)
        try:
            return await self._call(sku, visitor)
        finally:
            self._turn.release()

    async def _call(self, sku: str, visitor: str | None) -> list:
        if self._breaker.is_open:  # it opened while this one was waiting
            raise ShopUnreachable("pause")
        self._calls.append((time.monotonic(), visitor))
        try:
            tracks, memory = await self._ask(sku)
        except ShopUnreachable as exc:
            if visitor is not None:  # the site's own questions close nothing to visitors
                self._breaker.failure(str(exc))
            raise
        self._breaker.success()
        self._remember(sku, tracks, memory)
        return tracks

    def _remember(self, sku: str, tracks: list, memory: float) -> None:
        """Keep an answer; let go of the oldest ones, out of date or too many."""
        now = time.monotonic()
        self._known.pop(sku, None)
        self._known[sku] = (now + memory, tracks)
        while self._known:
            oldest = next(iter(self._known))
            if len(self._known) <= MAX_REMEMBERED and now < self._known[oldest][0]:
                break
            del self._known[oldest]

    async def _ask(self, sku: str) -> tuple:
        """(excerpts, seconds to remember them), or ShopUnreachable."""
        try:
            data = await self._http.get_json(PATH + quote(sku, safe=""), None, CALL)
            tracks = read_tracks(data, self._settings.audio_hosts)
        except NotPublished:
            if _TAKEN.fullmatch(sku):
                raise  # the route itself is away: this says nothing about the record
            tracks = []
        self._hear(sku, bool(tracks))
        return tracks, self._settings.tracks_memory if tracks else self._settings.silence_memory

    async def close(self) -> None:
        tasks = [question.answer for question in self._running.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
