"""The excerpts that visitors meet first, asked before they do."""

import asyncio
import logging
import time
from collections.abc import Callable

from .catalogue import Catalogue, CatalogueKeeper
from .config import ShopSettings
from .tracks import Tracks
from .upstream import ShopUnreachable

logger = logging.getLogger(__name__)

GAP = 1.0  # seconds between an answer and the next question
NEWEST = 20  # of all genres together: what a first screen of the list holds


class Ahead:
    """After each reading of the catalogue, goes down every genre until enough of its
    records can be heard. So `has_audio` is true where visitors arrive, and the first
    sound does not wait for the shop.

    One question at a time, and only while no visitor asks anything. A round ends when
    all is known, when the excerpts pause, when the shop is off, or after a few failures.
    """

    def __init__(
        self, keeper: CatalogueKeeper, tracks: Tracks, settings: ShopSettings,
        mode: Callable[[], str],
    ):
        self._keeper = keeper
        self._tracks = tracks
        self._settings = settings
        self._mode = mode
        self._failing = False

    async def run(self) -> None:
        """One round after each reading, forever."""
        done = None
        while True:
            await asyncio.sleep(GAP)
            if self._keeper.current is done:
                continue
            done = self._keeper.current
            try:
                await self._round(done)
            except Exception:  # whatever an answer holds, the next round must come
                logger.exception("shop excerpts: not asked ahead")

    async def _round(self, catalogue: Catalogue) -> None:
        lists = self._lists(catalogue)
        told: dict[str, bool] = {}  # each record is asked once a round, answer or not
        failures = 0
        while failures < self._settings.breaker_failures:
            if self._tracks.paused or self._mode() == "off":
                return
            if not self._tracks.busy:
                sku = self._next(lists, told)
                if sku is None:
                    return
                try:
                    told[sku], failures = bool(await self._tracks.ahead(sku)), 0
                    self._failing = False
                except ShopUnreachable as exc:
                    told[sku], failures, reason = False, failures + 1, exc
            await asyncio.sleep(GAP)
        if not self._failing:  # once per outage
            logger.warning(
                "shop excerpts: %d failures in a row (%s), not asked ahead until the next reading",
                failures, reason,
            )
        self._failing = True

    def _lists(self, catalogue: Catalogue) -> list:
        """(references, how many must be heard) of each list, the largest genres first."""
        genres = sorted(catalogue.by_genre.values(), key=len, reverse=True)
        lists = [(records, self._settings.tracks_ahead) for records in genres]
        lists.append((catalogue.page(None, None, "new", 2 * NEWEST, None, "buy")[1], NEWEST))
        return [([r["sku"] for r in records if r["has_audio"]], enough) for records, enough in lists]

    def _next(self, lists: list, told: dict) -> str | None:
        """The record to ask about now: first for the lists where the least can be heard."""
        best = None
        for skus, enough in lists:
            heard = 0
            for sku in skus:
                can = self._can_hear(sku, told)
                if can is None:
                    if best is None or heard < best[0]:
                        best = heard, sku
                    break
                heard += can
                if heard == enough:
                    break
        if best:
            return best[1]
        # Then the silent records further down: the shop may have added the file.
        return next((s for s in self._keeper.silent if self._can_hear(s, told) is None), None)

    def _can_hear(self, sku: str, told: dict) -> bool | None:
        """None: it has to be asked."""
        if sku in told:
            return told[sku]
        asked_at = self._keeper.silent.get(sku)
        if asked_at is not None and time.monotonic() - asked_at < self._settings.silence_memory:
            return False
        return self._tracks.remembers(sku) or None
