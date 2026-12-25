"""One shop per process: settings, door to yoyaku.io, catalogue, live check, excerpts."""

import asyncio

from .catalogue import CatalogueKeeper
from .config import ShopSettings, most_restrictive, own_mode
from .live import LiveCheck
from .tracks import Tracks
from .upstream import ShopHTTP


class Shop:
    def __init__(self, settings: ShopSettings):
        self.settings = settings
        self._http = ShopHTTP(settings)
        self.catalogue = CatalogueKeeper(self._http, settings)
        self.live = LiveCheck(self._http, settings, self.catalogue.hear)
        self.tracks = Tracks(self._http, settings)
        self._reader: asyncio.Task | None = None

    @property
    def mode(self) -> str:
        """What visitors may do now: the most restrictive of the two switches."""
        return most_restrictive(own_mode(), self.catalogue.shop_mode)

    def show(self, records: list) -> list:
        """Records as visitors may see them.

        What the live check heard since the last reading comes before the catalogue.
        An old catalogue gives no price, and nothing is announced on sale without one.
        """
        heard = self.catalogue.heard
        shown = [{**r, **heard[r["id"]].verdict} if r["id"] in heard else r for r in records]
        if self.catalogue.stale:
            shown = [
                {**r, "price": None, "state": "unavailable" if r["state"] == "buy" else r["state"]}
                for r in shown
            ]
        return shown

    def start(self) -> None:
        if self.settings.enabled:
            self.catalogue.load()
            self._reader = asyncio.create_task(self.catalogue.run())

    async def stop(self) -> None:
        if self._reader:
            self._reader.cancel()
            await asyncio.gather(self._reader, return_exceptions=True)
        await self.live.close()
        await self.tracks.close()
        await self._http.close()
