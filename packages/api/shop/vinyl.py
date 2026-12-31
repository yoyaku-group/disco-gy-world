"""Small, silent projection of the shop's physical edition. Never proxy sound or arbitrary assets."""

import asyncio
import re
import time
from collections import OrderedDict
from urllib.parse import quote

from .records import plain_text, track_keys
from .upstream import AHEAD, ShopHTTP, ShopUnreachable

_LABEL = re.compile(r"https://yoyaku\.io/wp-content/uploads/[\w./%+-]+\.(?:png|jpe?g|webp|avif)", re.I)
_POSITION = re.compile(r"[A-H](?:[0-9]{1,2})?")


def project(sku: str, data: dict) -> dict:
    if data.get("sku") != sku:
        raise ShopUnreachable("different pressing")
    images = data.get("assets")
    images = images if isinstance(images, dict) else {}
    labels = {}
    for letter in "abcdefgh":
        key = "label_" + letter
        url = images.get(key)
        # Some editions repeat the square sleeve as a placeholder for every face.
        if (isinstance(url, str) and len(url) <= 1024 and _LABEL.fullmatch(url)
                and url not in (images.get("cover_front"), images.get("cover_back"))):
            labels[key] = url
    tracks = []
    rows = data.get("tracklist")
    for row in rows[:100] if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        physical = plain_text(row.get("viewer_position")) or plain_text(row.get("position"))
        position = physical.upper()
        if not _POSITION.fullmatch(position):
            continue
        item = {"position": position, "title": plain_text(row.get("title")).lstrip("–—- ")}
        item.update(track_keys(row))
        tracks.append(item)
    return {"sku": sku, "assets": labels, "tracklist": tracks}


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
        except (ShopUnreachable, TimeoutError):
            result = {"sku": sku, "assets": {}, "tracklist": []}
            ttl = 60
        finally:
            self.pending.pop(sku, None)
        self.cache[sku] = (time.monotonic() + ttl, result)
        if len(self.cache) > 512:
            self.cache.popitem(last=False)
        return result
