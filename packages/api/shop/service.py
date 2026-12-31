"""One shop per process: settings, door to yoyaku.io, catalogue, live check, excerpts."""

import asyncio
from contextlib import suppress

from .ahead import Ahead
from .catalogue import CatalogueKeeper
from .config import ShopSettings, most_restrictive, own_mode
from .live import LiveCheck
from .tracks import Tracks
from .vinyl import Vinyl
from .upstream import ShopHTTP, ShopUnreachable, TooMany


class Shop:
    def __init__(self, settings: ShopSettings):
        self.settings = settings
        self._http = ShopHTTP(settings)
        self.catalogue = CatalogueKeeper(self._http, settings)
        self.live = LiveCheck(self._http, settings, self.catalogue.hear)
        self.tracks = Tracks(self._http, settings, self.catalogue.hear_tracks)
        self.vinyl = Vinyl(self._http)
        self._loops: list[asyncio.Task] = []

    @property
    def mode(self) -> str:
        """What visitors may do now: the most restrictive of the two switches."""
        return most_restrictive(own_mode(), self.catalogue.shop_mode)

    async def hear_switch(self) -> None:
        """Ask the shop where its own switch stands: every answer of the live check says it.

        Always about the same record, so that however many pages ask, one question leaves
        per `live_memory`.
        """
        listed = self.catalogue.current.by_id
        if own_mode() == "off" or not listed:
            return
        with suppress(ShopUnreachable, TooMany):  # its last word stands
            await self.live.check([next(iter(listed))], listed)

    def show(self, records: list) -> list:
        """Records as visitors may see them.

        What the live check heard since the last reading comes before the catalogue.
        An old catalogue gives no price, and nothing is announced on sale without one.
        A record whose excerpts cannot be played has none.
        """
        heard, silent = self.catalogue.heard, self.catalogue.silent
        shown = [{**r, **heard[r["id"]].verdict} if r["id"] in heard else r for r in records]
        shown = [{**r, "has_audio": False} if r["sku"] in silent else r for r in shown]
        if self.catalogue.stale:
            shown = [
                {**r, "price": None, "state": "unavailable" if r["state"] == "buy" else r["state"]}
                for r in shown
            ]
        return shown

    def start(self) -> None:
        if self.settings.enabled:
            self.catalogue.load()
            self.tracks.load()
            loops = [self.catalogue.run()]
            if self.settings.tracks_ahead:
                loops.append(Ahead(self.catalogue, self.tracks, self.settings, lambda: self.mode).run())
            self._loops = [asyncio.create_task(loop) for loop in loops]

    async def stop(self) -> None:
        for loop in self._loops:
            loop.cancel()
        await asyncio.gather(*self._loops, return_exceptions=True)
        await self.live.close()
        await self.vinyl.close()
        await self.tracks.close()
        await self.catalogue.close()
        await self._http.close()
