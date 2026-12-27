"""The only door to the shop: GET, fixed address, one pace, time limit, no redirect."""

import asyncio
import heapq
import itertools
import json
import logging
import time
import zlib
from datetime import datetime, timezone
from http.cookiejar import CookieJar, DefaultCookiePolicy

import httpx

from .config import USER_AGENT, ShopSettings

logger = logging.getLogger(__name__)

MAX_BYTES = 1_000_000  # largest answer accepted, once decompressed
CLOCKS_DIFFER = 60  # seconds that two healthy machines may disagree by


class ShopUnreachable(Exception):
    """The shop gave no usable answer. str() is a short reason, safe to log."""


class NotPublished(ShopUnreachable):
    """The shop answers, but it does not have this route."""


class TooMany(ShopUnreachable):
    """A crowd, here or at the shop, which is well: worth a second try in a moment."""


def copy_age(written: object) -> float:
    """Seconds since the shop wrote an answer that says when. 0 = just now.

    Under a minute counts as now, and so does a date in the future or no date.
    """
    try:
        date = datetime.fromisoformat(written)
        age = time.time() - (date if date.tzinfo else date.replace(tzinfo=timezone.utc)).timestamp()
    except (TypeError, ValueError, OverflowError):
        return 0.0
    return age if age > CLOCKS_DIFFER else 0.0


async def _read(response: httpx.Response, most: int) -> bytes:
    """The body, given up as soon as it is larger than `most`, even compressed."""
    encoding = response.headers.get("content-encoding", "identity").strip().lower()
    if encoding not in ("identity", "gzip"):
        raise ShopUnreachable("unexpected compression")
    unzip = zlib.decompressobj(wbits=31) if encoding == "gzip" else None
    body = bytearray()
    async for chunk in response.aiter_raw():
        body += unzip.decompress(chunk, most + 1 - len(body)) if unzip else chunk
        if len(body) > most:
            raise ShopUnreachable("answer too large")
    return bytes(body)


# Who leaves first when several questions wait for their turn.
BUYING, READING, LISTENING, AHEAD = range(4)


class Pace:
    """The rhythm of all our questions to the shop, and their order.

    The shop takes a few questions a second from one address, whatever they are about, and
    refuses the others. So all of them share one pace: a small group may leave at once, then
    one every 1/`per_second`. The next to leave is the one that matters most to somebody who
    buys, and among equals the one that came first.
    """

    AT_ONCE = 4  # questions that a quiet moment lets leave together

    def __init__(self, per_second: float):
        self._gap = 1 / per_second
        self._next = 0.0  # when the next one would leave if none ever left ahead of its time
        self._line: list = []  # heap of (order, number, its turn)
        self._numbers = itertools.count()
        self._clock: asyncio.TimerHandle | None = None

    def _wait(self) -> float:
        return self._next - (self.AT_ONCE - 1) * self._gap - time.monotonic()

    def _leaves(self) -> None:
        self._next = max(self._next, time.monotonic()) + self._gap

    async def turn(self, order: int) -> None:
        """Returns when this question may leave. One that is given up holds nobody back."""
        if not self._line and self._wait() <= 0:
            return self._leaves()
        turn = asyncio.get_running_loop().create_future()
        heapq.heappush(self._line, (order, next(self._numbers), turn))
        self._set_clock()
        await turn

    def _set_clock(self) -> None:
        if self._line and self._clock is None:
            self._clock = asyncio.get_running_loop().call_later(max(0.0, self._wait()), self._move)

    def _move(self) -> None:
        self._clock = None
        while self._line and (self._line[0][2].cancelled() or self._wait() <= 0):
            turn = heapq.heappop(self._line)[2]
            if not turn.cancelled():
                self._leaves()
                turn.set_result(None)
        self._set_clock()

    def hold(self, seconds: float) -> None:
        """The shop said "too many": nothing leaves for a moment."""
        self._next = max(self._next, time.monotonic() + seconds + (self.AT_ONCE - 1) * self._gap)


def _asked_to_wait(response: httpx.Response) -> float:
    """Seconds of a Retry-After, kept short: visitors wait behind it."""
    try:
        return min(5.0, max(1.0, float(response.headers.get("retry-after", ""))))
    except ValueError:  # a date, or nothing
        return 1.0


class ShopHTTP:
    def __init__(self, settings: ShopSettings):
        self._settings = settings
        self._pace = Pace(settings.calls_per_second)
        self.turn = self._pace.turn  # awaited before each get_json(), with its order
        self._client = httpx.AsyncClient(
            headers={
                "User-Agent": USER_AGENT, "Accept": "application/json", "Accept-Encoding": "gzip",
            },
            # No cookie is ever kept: all visitors would share one shop session.
            cookies=CookieJar(DefaultCookiePolicy(allowed_domains=[])),
            follow_redirects=False,
            limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
        )

    async def get_json(
        self, path: str, params: dict | None, limit: float, most: int = MAX_BYTES
    ) -> dict:
        """The JSON object served at `path`: `limit` seconds and `most` bytes in all."""
        if not self._settings.enabled:
            raise ShopUnreachable("not configured")
        try:
            # httpx limits each read; asyncio.timeout limits the whole exchange,
            # so a shop that sends one byte per second is cut as well.
            async with asyncio.timeout(limit):
                async with self._client.stream(
                    "GET", self._settings.base_url + path, params=params, timeout=limit
                ) as response:
                    if response.status_code == 404:
                        raise NotPublished("route not published")
                    if response.status_code == 429:
                        self._pace.hold(_asked_to_wait(response))
                        raise TooMany("HTTP 429")
                    if response.status_code != 200:
                        raise ShopUnreachable(f"HTTP {response.status_code}")
                    body = await _read(response, most)
            data = json.loads(body)
        except (TimeoutError, httpx.TimeoutException):
            raise ShopUnreachable("too slow") from None
        except httpx.HTTPError as exc:
            raise ShopUnreachable(type(exc).__name__) from None
        except httpx.InvalidURL:
            # httpx reads the address of a redirect even when it does not follow it.
            raise ShopUnreachable("unreadable redirect") from None
        except (ValueError, RecursionError, zlib.error):
            raise ShopUnreachable("answer is not JSON") from None
        if not isinstance(data, dict):
            raise ShopUnreachable("unexpected answer")
        return data

    async def close(self) -> None:
        await self._client.aclose()


class Breaker:
    """After N failures in a row, no call for a while. One success resets it."""

    def __init__(self, name: str, settings: ShopSettings):
        self._name = name
        self._limit = settings.breaker_failures
        self._pause = settings.breaker_pause
        self._failures = 0
        self._open_until = 0.0

    @property
    def is_open(self) -> bool:
        return time.monotonic() < self._open_until

    def success(self) -> None:
        if self._failures >= self._limit:
            logger.warning("shop %s: answering again", self._name)
        self._failures = 0
        self._open_until = 0.0

    def failure(self, reason: str) -> None:
        self._failures += 1
        if self._failures >= self._limit:
            self._open_until = time.monotonic() + self._pause
            if self._failures == self._limit:  # once per outage
                logger.warning(
                    "shop %s: %d failures in a row (%s), pause of %.0f s",
                    self._name, self._failures, reason, self._pause,
                )
