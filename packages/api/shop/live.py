"""Is this record on sale right now, and at what price? One gentle question to the shop.

However many visitors ask, the shop receives at most one call per `live_gap`
seconds, two at the same time, with up to 50 ids each, and never the same id
twice within `live_memory` seconds. These calls leave before all the others. When
the shop takes no more for a moment, the same ids leave again with the next call.
"""

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import Callable

from .config import ShopSettings
from .records import REASONS, judgement, valid_sku
from .upstream import BUYING, Breaker, ShopHTTP, ShopUnreachable, TooMany, copy_age

logger = logging.getLogger(__name__)

PATH = "/wp-json/yio/v1/world/availability"
PER_CALL = 50
PARALLEL = 2
GROUP_SECONDS = 0.02  # ids that arrive together leave together
MAX_WAITING = 500
MAX_WAITING_PER_VISITOR = 40  # two questions of 20 ids
# Ids that are not in the catalogue get a small share of the queue, so that
# somebody asking for random numbers cannot push real records out.
MAX_WAITING_UNKNOWN = 100


@dataclass
class _Slot:
    """One id: `answer` is shared by everybody who asks for it meanwhile."""

    listed: bool
    visitor: str | None  # who asked first
    # The item, or None when the shop did not answer for this id.
    answer: asyncio.Future = field(default_factory=lambda: asyncio.get_running_loop().create_future())
    since: float = field(default_factory=time.monotonic)
    answered_at: float = 0.0
    expires: float = float("inf")


class LiveCheck:
    def __init__(self, http: ShopHTTP, settings: ShopSettings, hear: Callable):
        self._http = http
        self._settings = settings
        self._hear = hear  # called with (when it was asked, mode, items)
        self._breaker = Breaker("live check", settings)
        self._slots: dict[int, _Slot] = {}
        self._waiting: list[int] = []
        self._senders: set = set()
        self._leaving = asyncio.Lock()
        self._next_call = 0.0

    async def check(self, wanted: list, listed: dict, visitor: str | None = None) -> tuple:
        """(time of the oldest answer, items in the order asked), or ShopUnreachable."""
        now = time.monotonic()
        for i in [i for i, slot in self._slots.items() if slot.expires <= now]:
            del self._slots[i]
        new = [i for i in wanted if i not in self._slots]
        if new:
            self._admit(new, listed, visitor)
        slots = [self._slots[i] for i in wanted]
        _, late = await asyncio.wait(
            [slot.answer for slot in slots], timeout=self._settings.live_timeout
        )
        if late:
            raise ShopUnreachable("too slow")
        items = [slot.answer.result() for slot in slots]
        if None in items:
            raise ShopUnreachable("no answer")
        return min(slot.answered_at for slot in slots), items

    def _admit(self, new: list, listed: dict, visitor: str | None) -> None:
        """Put new ids in the queue, or refuse at once. Refused ids leave no trace."""
        if not self._settings.enabled:
            raise ShopUnreachable("not configured")
        if self._breaker.is_open:
            raise ShopUnreachable("pause")
        unknown = [i for i in new if i not in listed]
        unknown_waiting = sum(not self._slots[i].listed for i in self._waiting)
        theirs = sum(self._slots[i].visitor == visitor for i in self._waiting)
        if (
            len(self._waiting) + len(new) > MAX_WAITING
            or (visitor is not None and theirs + len(new) > MAX_WAITING_PER_VISITOR)
            or (unknown and unknown_waiting + len(unknown) > MAX_WAITING_UNKNOWN)
        ):
            raise TooMany("too many questions")
        for i in new:
            self._slots[i] = _Slot(listed=i in listed, visitor=visitor)
        self._waiting.extend(new)
        if len(self._senders) < PARALLEL:
            # Its own task: a visitor who leaves does not cancel the others' answer.
            sender = asyncio.create_task(self._send())
            self._senders.add(sender)
            sender.add_done_callback(self._senders.discard)  # also when it never started

    async def _send(self) -> None:
        try:
            while self._waiting:
                async with self._leaving:
                    await asyncio.sleep(max(GROUP_SECONDS, self._next_call - time.monotonic()))
                    if not self._waiting:  # the other sender took them
                        return
                    await self._http.turn(BUYING)
                    self._next_call = time.monotonic() + self._settings.live_gap
                    batch, self._waiting[:] = self._waiting[:PER_CALL], self._waiting[PER_CALL:]
                await self._ask(batch)
        finally:  # at once: the next id must not count on a sender that has ended
            self._senders.discard(asyncio.current_task())

    async def _ask(self, batch: list) -> None:
        items, again = {}, []
        if self._breaker.is_open:  # it opened while these ids were waiting
            for i in batch:
                self._slots.pop(i).answer.set_result(None)
            return
        asked_at = time.monotonic()
        try:
            data = await self._http.get_json(
                PATH, {"ids": ",".join(map(str, batch))}, self._settings.live_timeout
            )
            items = _read(data)
            self._hear(asked_at, data.get("mode"), items)
            self._breaker.success()
        except TooMany as exc:  # these ids leave again, as long as somebody may be waiting
            now = time.monotonic()
            again = [i for i in batch if now - self._slots[i].since < self._settings.live_timeout]
            if len(again) < len(batch):
                self._breaker.failure(str(exc))
        except ShopUnreachable as exc:
            self._breaker.failure(str(exc))
        except Exception:
            logger.exception("shop live check: unexpected answer")
            self._breaker.failure("unexpected answer")
        finally:
            self._waiting[:0] = again
            self._answer([i for i in batch if i not in again], items)

    def _answer(self, batch: list, items: dict) -> None:
        for i in batch:
            slot = self._slots[i]
            slot.answered_at = time.time()
            slot.expires = time.monotonic() + self._settings.live_memory
            if not slot.answer.done():
                slot.answer.set_result(items.get(i))

    async def close(self) -> None:
        senders = list(self._senders)
        for sender in senders:
            sender.cancel()
        await asyncio.gather(*senders, return_exceptions=True)


def _read(data: dict) -> dict:
    """id -> item of the contract, for every id the shop pronounced itself on."""
    rows, unknown = data.get("items"), data.get("unknown_ids", [])
    if not isinstance(rows, list) or not isinstance(unknown, list):
        raise ShopUnreachable("unexpected answer")
    if copy_age(data.get("checked_at")):
        raise ShopUnreachable("old answer")
    items = {
        i: {"id": i, "sku": None, "state": "unavailable", "reason": "not_purchasable", "price": None}
        for i in unknown if type(i) is int
    }
    for row in rows:
        if not isinstance(row, dict) or type(row.get("id")) is not int:
            continue
        verdict = judgement(row)
        reason = row.get("reason")
        if verdict["state"] == "buy":
            reason = None
        elif row.get("state") == "buy":
            reason = "no_price"
        elif reason not in REASONS:
            reason = verdict["state"] if verdict["state"] in REASONS else "not_purchasable"
        sku = row["sku"] if valid_sku(row.get("sku")) else None
        items[row["id"]] = {"id": row["id"], "sku": sku, "reason": reason, **verdict}
    return items
