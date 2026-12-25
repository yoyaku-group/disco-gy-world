"""The only door to the shop: GET, fixed address, time limit, no redirect."""

import asyncio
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


class ShopHTTP:
    def __init__(self, settings: ShopSettings):
        self._settings = settings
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
