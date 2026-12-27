"""Audio excerpts of a record, from the shop's public player route.

An answer is kept for a day, on disk too, and the site asks for the others by itself while
nobody waits (ahead.py): a crowd finds nearly every excerpt here. One that has had its day is
still given, for a second day at most, until the site has asked again.

A supplier may keep its excerpts on its own server. The shop plays them through its sound server,
with a pass of an hour. For the suppliers named in the settings, the address given here is one of
ours (`clip_path`): it leads to the sound server, with the pass of the moment (`Tracks.clip`).
"""

import asyncio
import json
import logging
import re
import threading
import time
from collections import deque
from collections.abc import Callable, Coroutine
from typing import NamedTuple
from urllib.parse import quote, urlsplit

from .catalogue import MAX_PAGES, PER_PAGE
from .config import ShopSettings
from .disk import replace_json
from .records import BROKEN, plain_text
from .upstream import AHEAD, LISTENING, Breaker, NotPublished, ShopHTTP, ShopUnreachable, TooMany

logger = logging.getLogger(__name__)

PATH = "/wp-json/yoyaku/v1/audio/tracks/"
MAX_TRACKS = 20
MOST_ROWS = 100  # places in one answer of the shop
# The largest catalogue: while an answer is remembered, its record costs no call.
MAX_REMEMBERED = MAX_PAGES * PER_PAGE
# A question waits at most WAIT for a turn, then the shop has CALL to answer.
WAIT = 4.0
CALL = 4.0
PARALLEL = 2
PER_VISITOR = 2  # questions under way; the visitor's next ones wait behind these
PASS_LASTS = 3600
PASS_LEFT = 600  # when it is given, so that a pause does not end the excerpt
PASS_KEPT = 10  # at least: a browser asks for one excerpt in several pieces
WRITE_EVERY = 300  # seconds between two writings of what is known
# The shop's route takes these references for sure. To another one it may answer 404.
_TAKEN = re.compile(r"[A-Za-z0-9_-]{2,32}")
_PASS = re.compile(r"[A-Za-z0-9._-]{20,1000}")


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


def clip_path(sku: str, index: int) -> str:
    """Our own address of an excerpt that is heard through the shop's sound server."""
    return f"/api/shop/clip/{index}/{quote(sku, safe='')}"


def read_passes(data: dict, suppliers: frozenset, relay: str) -> dict[int, str]:
    """{place in the answer: address on the sound server, with its pass}, for the excerpts that
    these suppliers keep. Excerpts only ("p"): another pass opens the whole track."""
    rows = data.get("tracks")
    passes = {}
    for index, row in enumerate(rows[:MOST_ROWS] if isinstance(rows, list) else []):
        if not isinstance(row, dict) or row.get("audio_kind") != "p":
            continue
        kept, word = _audio_url(row.get("preview_url"), suppliers), row.get("token")
        url = _audio_url(row.get("stream_url"), frozenset([relay]))
        if kept and url and "?" not in url and isinstance(word, str) and _PASS.fullmatch(word):
            passes[index] = f"{url}?token={word}"
    return passes


def read_tracks(data: dict, hosts: frozenset, clips: dict[int, str] | None = None) -> list:
    """The usable excerpts. No list at all is an error of the shop, not "no excerpt".

    `clips`: the address to give for an excerpt that is not on one of these hosts.
    """
    rows = data.get("tracks")
    if not isinstance(rows, list):
        raise ShopUnreachable("unexpected answer")
    tracks = []
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            continue
        url = _audio_url(row.get("preview_url"), hosts) or (clips or {}).get(index)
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
        self._known: dict[str, tuple] = {}  # sku -> (until, tracks), oldest first
        self._passes: dict[str, tuple] = {}  # sku -> (until, {place: address}), never on the disk
        self._running: dict[str, _Question] = {}
        self._calls: deque = deque()  # (when, for which visitor), last minute
        self._waiting: list[str] = []  # the visitor of each question without a turn yet
        self._turn = asyncio.Semaphore(PARALLEL)
        self._news = False  # is something known that the disk does not hold?
        self._written_at = time.monotonic()
        self._disk_ok = True
        self._writing = threading.Lock()

    @property
    def busy(self) -> bool:
        """Is a question under way?"""
        return bool(self._running)

    @property
    def paused(self) -> bool:
        """Has the shop failed too often to be asked now?"""
        return self._breaker.is_open

    def remembers(self, sku: str) -> bool:
        """Is there something to hear, and no need yet to ask again?"""
        until, tracks = self._known.get(sku, (0.0, None))
        return bool(tracks) and time.monotonic() < until

    def _extra(self, tracks: list) -> float:
        """Seconds for which an answer that has had its day is still given."""
        return self._settings.tracks_memory if tracks and self._settings.tracks_ahead else 0.0

    def _given(self, sku: str) -> list | None:
        """What a visitor gets at once, or None: the shop has to be asked."""
        until, tracks = self._known.get(sku, (0.0, []))
        return tracks if time.monotonic() < until + self._extra(tracks) else None

    async def ahead(self, sku: str) -> list:
        """The same answer, asked by the site itself for the visitors to come.

        It takes no turn of theirs, and one who asks for this record meanwhile shares it.
        """
        self._check(None)
        return await asyncio.shield(self._start(sku, None, self._call(sku, None)))

    async def of(self, sku: str, visitor: str) -> list:
        """The excerpts, or ShopUnreachable: within WAIT + CALL in any case."""
        return await self._within(self._answer(sku, visitor, self._given))

    async def clip(self, sku: str, index: int, visitor: str) -> str | None:
        """Where the excerpt of `clip_path` is heard now, or None: there is none at this place."""
        if not any(t["url"] == clip_path(sku, index) for t in await self.of(sku, visitor)):
            return None  # nothing asked for an address that nobody was given
        if self._open(sku) is None:
            await self._within(self._answer(sku, visitor, self._open))
        return (self._open(sku) or {}).get(index)

    @staticmethod
    async def _within(answer: Coroutine) -> list | dict:
        try:
            async with asyncio.timeout(WAIT + CALL):
                return await answer
        except TimeoutError:
            raise TooMany("too many questions") from None

    def _open(self, sku: str) -> dict | None:
        """The passes of this record that can still be given."""
        until, passes = self._passes.get(sku, (0.0, None))
        return passes if time.monotonic() < until else None

    async def _answer(self, sku: str, visitor: str, known: Callable) -> list | dict:
        """From memory, or from the shop once this visitor has a place."""
        gives_up = time.monotonic() + WAIT
        while True:
            found = known(sku)
            if found is not None:
                return found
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
                        raise TooMany("too many questions")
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
            # None: the site itself, which asks ahead of everybody (ahead.py)
            or (visitor is not None and asked.count(visitor) >= self._settings.tracks_per_visitor)
        ):
            raise TooMany("too many questions")

    async def _fetch(self, sku: str, visitor: str) -> list:
        """The answer of the shop, once a turn is free."""
        try:
            async with asyncio.timeout(WAIT):
                await self._turn.acquire()
        except TimeoutError:
            # A crowd, not a failure of the shop: the breaker does not hear of it.
            raise TooMany("too many questions") from None
        finally:
            self._waiting.remove(visitor)
        try:
            return await self._call(sku, visitor)
        finally:
            self._turn.release()

    async def _call(self, sku: str, visitor: str | None) -> list:
        await self._http.turn(AHEAD if visitor is None else LISTENING)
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
        self._known.pop(sku, None)
        self._known[sku] = (time.monotonic() + memory, tracks)
        self._news = True
        while self._known:
            oldest = next(iter(self._known))
            if len(self._known) <= MAX_REMEMBERED and self._given(oldest) is not None:
                break
            del self._known[oldest]

    async def _ask(self, sku: str) -> tuple:
        """(excerpts, seconds to remember them), or ShopUnreachable."""
        try:
            data = await self._http.get_json(PATH + quote(sku, safe=""), None, CALL)
            tracks = self._read(sku, data)
        except NotPublished:
            if _TAKEN.fullmatch(sku):
                raise  # the route itself is away: this says nothing about the record
            tracks = []
        self._hear(sku, bool(tracks))
        return tracks, self._settings.tracks_memory if tracks else self._settings.silence_memory

    def _read(self, sku: str, data: dict) -> list:
        """The excerpts of an answer. Its passes are kept apart, as long as they can be given."""
        now, ends, settings = time.monotonic(), data.get("expires_at"), self._settings
        passes = {}
        if type(ends) is int:
            passes = read_passes(data, settings.audio_suppliers, settings.audio_relay)
        self._passes = {other: kept for other, kept in self._passes.items() if now < kept[0]}
        if passes:
            lasts = min(ends - time.time(), PASS_LASTS)
            self._passes[sku] = (now + max(lasts - PASS_LEFT, PASS_KEPT), passes)
        clips = {index: clip_path(sku, index) for index in passes}
        return read_tracks(data, settings.audio_hosts, clips)

    # -- disk ----------------------------------------------------------------

    def load(self) -> None:
        """Take back what was known. A damaged file counts as no file."""
        try:
            data = json.loads(self._settings.tracks_file.read_text(encoding="utf-8"))
            if data["shop"] != self._settings.base_url:
                raise ValueError("written for another shop")
            known = {}
            same = data.get("heard_on") == self._heard_on
            for sku, (until, tracks) in list(data["known"].items())[-MAX_REMEMBERED:]:
                if not tracks and not same:
                    continue  # it was silent with the servers allowed then: asked again
                memory = self._settings.tracks_memory if tracks else self._settings.silence_memory
                left = min(float(until) - time.time(), memory)
                if left > -self._extra(tracks) and all(self._still_good(sku, t) for t in tracks):
                    known[sku] = (time.monotonic() + left, tracks[:MAX_TRACKS])
            self._known = known
        except FileNotFoundError:
            pass
        except Exception as exc:  # whatever is in the file, the API must start
            logger.warning("shop audio: file ignored (%s: %s)", type(exc).__name__, exc)

    @property
    def _heard_on(self) -> list:
        return sorted(self._settings.audio_hosts | self._settings.audio_suppliers)

    def _still_good(self, sku: str, track: dict) -> bool:
        """Read again, it is the same. The hosts allowed may have changed since."""
        url, clips = track["url"], {}
        if self._settings.audio_suppliers and isinstance(url, str) and url.startswith("/"):
            clips = {0: url} if url in (clip_path(sku, n) for n in range(MOST_ROWS)) else {}
        row = {**track, "preview_url": url}
        return read_tracks({"tracks": [row]}, self._settings.audio_hosts, clips) == [track]

    async def keep(self) -> None:
        """Write what is new, now and then."""
        if self._news and time.monotonic() - self._written_at >= WRITE_EVERY:
            await self._save()

    async def _save(self) -> None:
        self._news, self._written_at = False, time.monotonic()
        await asyncio.to_thread(self._write)

    def _write(self) -> None:
        with self._writing:  # what is known now, not when it was asked: the last one is the newest
            clock = time.time() - time.monotonic()
            data = {
                "shop": self._settings.base_url,
                "heard_on": self._heard_on,
                "known": {
                    sku: [until + clock, tracks] for sku, (until, tracks) in dict(self._known).items()
                },
            }
            try:
                replace_json(self._settings.tracks_file, data)
                self._disk_ok = True
            except Exception as exc:  # what is in memory is good: never stop for the disk
                if self._disk_ok:
                    logger.warning("shop audio: file not written (%s)", exc)
                self._disk_ok, self._news = False, True

    async def close(self) -> None:
        tasks = [question.answer for question in self._running.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if self._news:
            await self._save()
