"""Small, silent projection of the shop's physical edition. Never proxy sound or arbitrary assets."""

import asyncio
import logging
import re
import time
from collections import OrderedDict
from urllib.parse import quote, unquote

from .records import plain_text, track_keys
from .upstream import AHEAD, NotPublished, ShopHTTP, ShopUnreachable

logger = logging.getLogger(__name__)

_LABEL = re.compile(r"https://yoyaku\.io/wp-content/uploads/[\w./%+-]+\.(?:png|jpe?g|webp|avif)", re.I | re.ASCII)
_POSITION = re.compile(r"[A-H](?:[0-9]{1,2})?")


def _label(url: object) -> bool:
    if not isinstance(url, str) or len(url) > 1024 or not _LABEL.fullmatch(url):
        return False
    decoded = unquote(url)
    return ("%" not in decoded and "\\" not in decoded
            and not {".", ".."}.intersection(decoded.split("/")))


def project(sku: str, data: dict) -> dict:
    if data.get("sku") != sku:
        raise ShopUnreachable("different pressing")
    images, rows = data.get("assets"), data.get("tracklist")
    if images is not None and not isinstance(images, dict):
        raise ShopUnreachable("invalid artwork")
    if rows is not None and not isinstance(rows, list):
        raise ShopUnreachable("invalid tracklist")
    images = images or {}
    tracks = []
    for row in (rows or [])[:100]:
        if not isinstance(row, dict):
            continue
        position = plain_text(row.get("viewer_position")).upper()
        if not _POSITION.fullmatch(position):
            position = plain_text(row.get("position")).upper()
        if not _POSITION.fullmatch(position):
            continue
        item = {"position": position, "title": plain_text(row.get("title")).lstrip("–—- ")}
        item.update(track_keys(row))
        tracks.append(item)
    labels = {}
    # The shop can pad a single record with the same scan for sides C–F.
    count = str(data.get("disc_count"))
    # A bonus disc may not be included in the declared LP count.
    declared = int(count) if count in ("1", "2", "3", "4") else None
    physical = max(((ord(t["position"][0]) - ord("A")) // 2 + 1 for t in tracks), default=0)
    discs = max(declared, physical) if declared else None
    limit = 2 * (discs or 4)
    for index, letter in enumerate("abcdefgh"[:limit]):
        key = "label_" + letter
        url = images.get(key)
        # Some editions repeat the square sleeve as a placeholder for every face.
        if not discs and index >= 2 * max(physical, 1) and url in labels.values():
            continue
        if _label(url) and url not in (images.get("cover_front"), images.get("cover_back")):
            labels[key] = url
    answer = {"sku": sku, "assets": labels, "tracklist": tracks}
    if discs:
        answer["disc_count"] = discs
    return answer


class Vinyl:
    """Artwork yields to playback and purchases. Bound memory, pending work and upstream load."""

    def __init__(self, http: ShopHTTP):
        self.http = http
        self.cache = OrderedDict()
        self.pending = {}

    async def close(self):
        tasks = list(self.pending.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def of(self, sku: str) -> dict:
        if sku in self.pending:
            return await asyncio.shield(self.pending[sku])
        if sku in self.cache:
            expires, answer = self.cache[sku]
            if expires > time.monotonic():
                return answer
            del self.cache[sku]
        if len(self.pending) >= 3:
            raise ShopUnreachable("artwork busy")
        task = self.pending[sku] = asyncio.create_task(self._read(sku))
        return await asyncio.shield(task)

    async def _read(self, sku):
        try:
            async with asyncio.timeout(4):
                await self.http.turn(AHEAD)
                body = await self.http.get_json(
                    f"/wp-json/yoyaku/v1/app/product/{quote(sku, safe='')}/viewer",
                    {"sound": "0"}, 3, 128_000,
                )
                result = project(sku, body)
                ttl = 1800
        except NotPublished:
            result = {"sku": sku, "assets": {}, "tracklist": []}
            ttl = 60
        except (ShopUnreachable, TimeoutError) as error:
            logger.warning("Vinyl metadata unavailable for %s (%s)", sku, type(error).__name__)
            raise ShopUnreachable("edition unavailable") from error
        finally:
            self.pending.pop(sku, None)
        self.cache[sku] = (time.monotonic() + ttl, result)
        if len(self.cache) > 512:
            self.cache.popitem(last=False)
        return result
