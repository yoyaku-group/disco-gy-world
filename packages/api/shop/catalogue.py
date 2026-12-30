"""The list of records on sale: read from the shop, kept in memory and on disk."""

import asyncio
import base64
import json
import logging
import math
import threading
import time
from datetime import datetime, timezone
from functools import cached_property
from typing import NamedTuple

from .config import ShopSettings, parse_mode
from .disk import replace_json
from .records import clean_record, is_music, judgement
from .text import OPTIONAL, compact, distance_within, fold, fold_apart
from .upstream import READING, NotPublished, ShopHTTP, ShopUnreachable, copy_age

logger = logging.getLogger(__name__)

PATH = "/wp-json/yio/v1/world/catalogue"
PER_PAGE = 200
MAX_PAGES = 200
MAX_PAGE_BYTES = 5_000_000
SNAPSHOT_VERSION = 1
MAX_WORDS = 10  # different words of a visitor's text compared with each record
MAX_WORD = 30  # letters of a word that may hold a typing mistake
_LAST = 10**12  # sorts a record without price after all the others
# What a list can be limited to: records to buy now, or records announced for later.
STATES = {"buy": ("buy",), "later": ("reserve", "preorder", "soon")}


def iso(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class BadCursor(ValueError):
    pass


class _Entry:
    """A record with everything that searching and sorting need, computed once."""

    __slots__ = ("record", "sku", "fields", "words", "pieces", "keys")

    def __init__(self, record: dict):
        self.record = record
        self.sku = compact(record["sku"])
        names = [record["title"], *record["artists"], *record["labels"]]
        self.fields = list(dict.fromkeys(form(t) for form in (fold, fold_apart) for t in names))
        texts = [f.split() for f in [*self.fields, fold(record["sku"])]]
        self.words = " " + " ".join(" ".join(words) for words in texts)
        # Every text glued from each of its words on: "soundstream" finds "Sound
        # Stream", but "house" does not find "Warehouse".
        self.pieces = "|" + "|".join(
            "".join(words[i:]) for words in texts for i in range(len(words))
        )
        price = record["price"]["amount_minor"] if record["price"] else None
        newest = -record["id"]
        self.keys = {
            "new": (-int((record["added_at"] or "0").replace("-", "")), newest),
            "price_asc": (_LAST if price is None else price, newest),
            "price_desc": (_LAST if price is None else -price, newest),
        }

    def score(self, folded: str, joined: str, words: list) -> int:
        """0 = no match. Catalogue number, then exact name, then words, then pieces."""
        if joined == self.sku:
            return 100
        if len(joined) >= 3 and self.sku.startswith(joined):
            return 90
        if folded in self.fields:
            return 85
        if any(f.startswith(folded + " ") for f in self.fields):
            return 70
        if all(f" {word}" in self.words for word in words):
            return 60
        if len(joined) >= 3 and f"|{joined}" in self.pieces:
            return 40
        return 0


class Catalogue:
    """One complete reading of the shop. Never modified: a new one replaces it."""

    def __init__(self, records: list, updated_at: float | None):
        self.updated_at = updated_at
        self._entries = [_Entry(r) for r in {r["id"]: r for r in records}.values()]
        self._by_sku = {e.record["sku"].casefold(): e.record for e in self._entries}
        self._by_sku.update({e.record["sku"]: e.record for e in self._entries})
        self.by_id = {e.record["id"]: e.record for e in self._entries}
        # Index a snapshot once. Duplicate Discogs IDs must never select an arbitrary SKU.
        exclusive = {}
        for item in self.by_id.values():
            key = item.get("discogs_id")
            if key:
                exclusive[key] = None if key in exclusive else item
        self.editions = {key: item for key, item in exclusive.items() if item}
        self._sorted = {
            sort: sorted(self._entries, key=lambda e: e.keys[sort])
            for sort in ("new", "price_asc", "price_desc")
        }
        # A count says what can be bought now: a pre-order or a held record is listed, not counted.
        self.genre_counts: dict = {}
        self.unplaced = self.on_sale = 0
        for record in self.by_id.values():
            if record["state"] != "buy":
                continue
            self.on_sale += 1
            self.unplaced += not record["genres"]
            for slug in record["genres"]:
                self.genre_counts[slug] = self.genre_counts.get(slug, 0) + 1

    def __len__(self) -> int:
        return len(self._entries)

    @property
    def records(self) -> list:
        return [e.record for e in self._entries]

    def find(self, sku: str) -> dict | None:
        return self._by_sku.get(sku) or self._by_sku.get(sku.casefold())

    @cached_property
    def by_genre(self) -> dict:
        """The records that can be bought now, newest first, per genre slug."""
        found: dict = {slug: [] for slug in self.genre_counts}
        for entry in self._sorted["new"]:
            if entry.record["state"] == "buy":
                for slug in entry.record["genres"]:
                    found[slug].append(entry.record)
        return found

    def _matches(self, entries: list, q: str) -> list:
        """(score, entry) of every entry that answers the text, order kept.

        Reads all the entries twice at most, whatever the text: other visitors wait meanwhile.
        """
        folded = fold(q)
        found = _scan(entries, folded)
        if not found:
            start, _, last = folded.rpartition(" ")
            if start and any(o.startswith(last) for o in OPTIONAL):
                # "here an": the visitor is typing "here and now".
                found = _scan(entries, start)
        return found

    @cached_property
    def _title_words(self) -> dict:
        """The entries of each word of a title. Made at the first text that nothing answers."""
        index: dict = {}
        for entry in self._sorted["new"]:
            title = entry.record["title"]
            for word in {*fold(title).split(), *fold_apart(title).split()}:
                index.setdefault(word, []).append(entry)
        return index

    def _close_titles(self, q: str) -> list:
        """Entries whose title has every word of the text, typing mistakes allowed:
        one in a word of 4 to 6 letters, two in a longer one, none in a short word
        or a number. Fewest mistakes first, then newest."""
        answers = None  # entry: mistakes
        for word in list(dict.fromkeys(fold(q).split()))[:MAX_WORDS]:
            if word in self._title_words:
                near = [(word, 0)]
            elif 4 <= len(word) <= MAX_WORD and not any(c.isdigit() for c in word):
                limit = 1 if len(word) < 7 else 2
                near = [
                    (known, mistakes) for known in self._title_words
                    if (mistakes := distance_within(word, known, limit)) is not None
                ]
            else:
                return []
            here: dict = {}
            for known, mistakes in near:
                for entry in self._title_words[known]:
                    here[entry] = min(mistakes, here.get(entry, mistakes))
            answers = here if answers is None else {
                entry: answers[entry] + mistakes for entry, mistakes in here.items() if entry in answers
            }
            if not answers:
                return []
        return sorted(answers or (), key=lambda e: (answers[e], e.keys["new"]))

    def search(self, q: str, limit: int) -> list:
        """Best answers first, newest first among equals. Before all of them, the record
        whose catalogue number is written as typed: "FS007" and "FS-007" are two records.
        When nothing answers the text as written, the titles close to it."""
        found = self._matches(self._sorted["new"], q[:100])
        if not found:
            return [e.record for e in self._close_titles(q[:100])[:limit]]
        typed = q.strip().casefold()
        found.sort(key=lambda pair: (pair[1].record["sku"].casefold() != typed, -pair[0]))
        return [e.record for _, e in found[:limit]]

    def page(
        self, genre: str | None, q: str | None, sort: str, limit: int, cursor: str | None,
        state: str | None = None,
    ) -> tuple:
        """(total, records, next cursor). The cursor marks a position in the order, not
        a page number: records that arrive or leave meanwhile give no duplicate. By
        price, a record whose price changes meanwhile can appear twice or be missed."""
        entries = self._sorted[sort]
        if genre is not None:
            entries = [e for e in entries if genre in e.record["genres"]]
        if state is not None:
            entries = [e for e in entries if e.record["state"] in STATES[state]]
        if q and q.strip():
            entries = [e for _, e in self._matches(entries, q)]
        total = len(entries)
        if cursor:
            after = _read_cursor(cursor, sort)
            entries = [e for e in entries if e.keys[sort] > after]
        shown = entries[:limit]
        more = _write_cursor(sort, shown[-1].keys[sort]) if len(entries) > limit else None
        return total, [e.record for e in shown], more


def _read_heard(saved: object, by_id: dict, now: float) -> dict:
    """The verdicts of a snapshot; an entry that cannot be read is left out."""
    heard = {}
    for key, entry in saved.items() if isinstance(saved, dict) else ():
        try:
            asked, state, price = entry
            record_id, age = int(key), now - float(asked)
        except (TypeError, ValueError, OverflowError):
            continue
        if record_id in by_id and -60 <= age <= now:  # NaN too is left out
            verdict = judgement({"state": state, "price": price})
            heard[record_id] = Heard(time.monotonic() - max(0.0, age), verdict)
    return heard


def _read_silent(saved: object, catalogue: Catalogue, now: float) -> dict:
    """The records without an excerpt of a snapshot; an entry that cannot be read is left out."""
    silent = {}
    for sku, asked in saved.items() if isinstance(saved, dict) else ():
        try:
            age = now - float(asked)
        except (TypeError, ValueError, OverflowError):
            continue
        if catalogue.find(sku) and -60 <= age <= now:  # NaN too is left out
            silent[sku] = time.monotonic() - max(0.0, age)
    return silent


def _scan(entries: list, folded: str) -> list:
    """(score, entry) of every entry that answers a text already folded."""
    if not folded:
        return []
    joined = folded.replace(" ", "")
    words = list(dict.fromkeys(folded.split()))[:MAX_WORDS]
    scored = ((e.score(folded, joined, words), e) for e in entries)
    return [(score, e) for score, e in scored if score]


def _write_cursor(sort: str, key: tuple) -> str:
    return base64.urlsafe_b64encode(f"{sort}:{key[0]}:{key[1]}".encode()).decode().rstrip("=")


def _read_cursor(cursor: str, sort: str) -> tuple:
    try:
        text = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode("ascii")
        made_for, first, second = text.split(":")
        key = (int(first), int(second))
    except ValueError:
        raise BadCursor("unknown cursor") from None
    if made_for != sort:
        raise BadCursor("this cursor belongs to another sort order")
    return key


class Heard(NamedTuple):
    """What the live check learned about a record: its state and its price."""

    asked_at: float  # time.monotonic()
    verdict: dict


class _Reading:
    """The items of one or two readings, and when each one was asked (monotonic)."""

    def __init__(self):
        self.items: dict = {}
        self.asked_at: dict = {}
        self.total = 0

    @property
    def missing(self) -> int:
        return max(0, self.total - len(self.items))


class CatalogueKeeper:
    """Keeps `current` as fresh as the shop allows, and remembers the shop's mode."""

    def __init__(self, http: ShopHTTP, settings: ShopSettings):
        self._http = http
        self._settings = settings
        self.current = Catalogue([], None)
        # Ages are measured with time.monotonic(): the clock of the machine can jump.
        self._read_at = 0.0
        self._mode = "off"
        self._mode_at = -math.inf
        self.heard: dict[int, Heard] = {}
        self.silent: dict[str, float] = {}  # sku: when the shop had no excerpt that we can play
        self._gaps = (0, 0)
        self._said: str | None = None
        self._disk_ok = True
        self._writing = threading.Lock()
        self._noted: tuple = ("off", {})  # mode and verdicts of the last file written
        self._silent_noted: set = set()  # and the records without an excerpt

    # -- state ---------------------------------------------------------------

    @property
    def age(self) -> float | None:
        if self.current.updated_at is None:
            return None
        return max(0.0, time.monotonic() - self._read_at)

    @property
    def stale(self) -> bool:
        return self.age is None or self.age > self._settings.stale_after

    @property
    def shop_mode(self) -> str:
        """The shop's own switch. Not heard for too long = not known = "off"."""
        if time.monotonic() - self._mode_at > self._settings.stale_after:
            return "off"
        return self._mode

    @property
    def last_mode(self) -> str:
        """The last word heard from the shop, however old."""
        return self._mode

    def hear_mode(self, value: object) -> None:
        self._mode, self._mode_at = parse_mode(value), time.monotonic()

    def hear(self, asked_at: float, mode: object, items: dict) -> None:
        """An answer of the live check, kept until a reading that started after it."""
        self.hear_mode(mode)
        for i, item in items.items():
            known = self.heard.get(i)
            if i in self.current.by_id and (known is None or known.asked_at <= asked_at):
                self.heard[i] = Heard(asked_at, {k: item[k] for k in ("state", "price")})
        # A sale, a new price, sales closed: written at once, for the next start.
        if self.current.updated_at and self._news() != self._noted:
            asyncio.get_running_loop().run_in_executor(None, self._save)

    def hear_tracks(self, sku: str, playable: bool) -> None:
        """An answer about excerpts: some records listed with audio have nothing to play."""
        if playable:
            self.silent.pop(sku, None)
        elif self.current.find(sku):
            self.silent[sku] = time.monotonic()

    def _differing(self) -> dict:
        """What was heard that the catalogue does not say."""
        return {
            i: heard for i, heard in dict(self.heard).items()
            if i in self.current.by_id
            and any(self.current.by_id[i][k] != v for k, v in heard.verdict.items())
        }

    def _news(self) -> tuple:
        return self._mode, {i: heard.verdict for i, heard in self._differing().items()}

    # -- disk ----------------------------------------------------------------

    def load(self) -> None:
        """Take back the last good reading. A damaged file counts as no file."""
        try:
            data = json.loads(self._settings.snapshot.read_text(encoding="utf-8"))
            if data["version"] != SNAPSHOT_VERSION or data["shop"] != self._settings.base_url:
                raise ValueError("written by another version or for another shop")
            now = time.time()
            updated_at, mode_at = float(data["updated_at"]), float(data["mode_at"])
            if not all(0 <= date <= now + 60 for date in (updated_at, mode_at)):  # NaN too
                raise ValueError("impossible date")
            records = [clean_record(r, self._settings) for r in data["records"]]
            self.current = Catalogue([r for r in records if r], updated_at)
            self._read_at = time.monotonic() - max(0.0, now - updated_at)
            self._mode = parse_mode(data["mode"])
            self._mode_at = time.monotonic() - max(0.0, now - mode_at)
            self.heard = _read_heard(data.get("heard"), self.current.by_id, now)
            if data.get("heard_on") == self._settings.heard_on:
                self.silent = _read_silent(data.get("silent"), self.current, now)
            self._noted, self._silent_noted = self._news(), set(self.silent)
        except FileNotFoundError:
            pass
        except Exception as exc:  # whatever is in the file, the API must start
            logger.warning("shop catalogue: snapshot ignored (%s: %s)", type(exc).__name__, exc)

    def _save(self) -> None:
        """Write next to the file, then swap: a crash leaves the old one whole."""
        with self._writing:  # the last call writes last
            self._write()

    def _write(self) -> None:
        noted, silent = self._news(), dict(self.silent)
        data = {
            "version": SNAPSHOT_VERSION,
            "shop": self._settings.base_url,
            "updated_at": self.current.updated_at,
            "mode": self._mode,
            "mode_at": max(0.0, time.time() - (time.monotonic() - self._mode_at)),
            "records": self.current.records,
            "heard": {
                str(i): [time.time() - (time.monotonic() - heard.asked_at),
                         heard.verdict["state"], heard.verdict["price"]]
                for i, heard in self._differing().items()
            },
            "heard_on": self._settings.heard_on,
            "silent": {
                sku: time.time() - (time.monotonic() - asked_at)
                for sku, asked_at in silent.items()
            },
        }
        try:
            replace_json(self._settings.snapshot, data)
            self._disk_ok, self._noted, self._silent_noted = True, noted, set(silent)
        except Exception as exc:  # the catalogue in memory is good: never stop for the disk
            if self._disk_ok:
                logger.warning("shop catalogue: snapshot not written (%s)", exc)
            self._disk_ok = False

    async def close(self) -> None:
        """Write what the excerpts taught since the last reading."""
        if self.current.updated_at and set(self.silent) != self._silent_noted:
            await asyncio.to_thread(self._save)

    # -- reading -------------------------------------------------------------

    async def _read_all(self) -> _Reading:
        """Every item of the shop, or ShopUnreachable."""
        reading = _Reading()
        await self._read_pages(reading)
        if reading.missing:
            # A sale during the reading moves records from one page to another.
            again = _Reading()
            await self._read_pages(again)
            if again.missing:
                again.items = {**reading.items, **again.items}
                again.asked_at = {**reading.asked_at, **again.asked_at}
            reading = again
        if reading.missing > reading.total * 0.02:
            raise ShopUnreachable(
                f"incomplete: {len(reading.items)} records of {reading.total}"
            )
        return reading

    async def _read_pages(self, reading: _Reading) -> None:
        """One page at a time."""
        page = 1
        while True:
            await self._http.turn(READING)
            asked_at = time.monotonic()
            data = await self._http.get_json(
                PATH, {"page": page, "per_page": PER_PAGE}, self._settings.page_timeout,
                MAX_PAGE_BYTES,
            )
            rows, pages, total = data.get("items"), data.get("pages"), data.get("total")
            if not (isinstance(rows, list) and type(pages) is int and type(total) is int):
                raise ShopUnreachable("unexpected answer")
            old = copy_age(data.get("generated_at"))
            if not old:
                self.hear_mode(data.get("mode"))
            found = {r["id"]: r for r in rows if isinstance(r, dict) and type(r.get("id")) is int}
            reading.items.update(found)
            reading.asked_at.update(dict.fromkeys(found, asked_at - old))
            reading.total = total
            if page >= pages:
                break
            if not rows or page >= MAX_PAGES:
                raise ShopUnreachable(f"page {page} of {pages} ends the list too early")
            page += 1

    async def refresh(self) -> bool:
        """One reading. Replaces the catalogue only if it is complete and plausible."""
        started = time.monotonic()
        mode_before = self._mode
        try:
            reading = await self._read_all()
            # As old as its oldest page.
            read_at = min(reading.asked_at.values(), default=started)
            fresh = await asyncio.to_thread(
                self._build, reading, time.time() - (time.monotonic() - read_at)
            )
            if len(fresh) < len(self.current) * self._settings.min_ratio:
                raise ShopUnreachable(
                    f"refused: {len(fresh)} records after {len(self.current)}"
                )
        except NotPublished:
            self._say("not published", logging.INFO, "the shop does not publish it yet")
            fresh = None
        except ShopUnreachable as exc:
            self._say(str(exc).split(":")[0], logging.WARNING, f"not updated, {exc}")
            fresh = None
        except Exception:
            # The reading loop must outlive any surprise in an answer.
            if self._said != "error":
                logger.exception("shop catalogue: not updated")
            self._said, fresh = "error", None
        else:
            self.current, self._read_at = fresh, read_at
            self.heard = {
                i: heard for i, heard in self.heard.items()
                if i in fresh.by_id and heard.asked_at > reading.asked_at[i]
            }
            # Believed until it is asked again. When nobody does, the shop's word is back.
            too_old = time.monotonic() - 2 * self._settings.silence_memory
            self.silent = {
                sku: asked_at for sku, asked_at in self.silent.items()
                if asked_at > too_old and fresh.find(sku)
            }
            if self._said not in (None, "ok"):
                self._say("ok", logging.WARNING, f"updated again, {len(fresh)} records")
        if fresh is not None or (self.current.updated_at and self._mode != mode_before):
            await asyncio.to_thread(self._save)
        return fresh is not None

    def _build(self, reading: _Reading, updated_at: float) -> Catalogue:
        cleaned = [clean_record(item, self._settings) for item in reading.items.values()]
        records = [r for r in cleaned if r]
        gaps = (reading.missing, len(cleaned) - len(records))
        if gaps != self._gaps and any(gaps):
            logger.warning(
                "shop catalogue: of %d records, %d were not sent and %d are unreadable",
                reading.total, *gaps,
            )
        self._gaps = gaps
        # Left out: merchandise, and what the shop should not send, as it is not in stock.
        return Catalogue(
            [r for r in records if r["price"] and r["state"] != "sold_out" and is_music(r)],
            updated_at,
        )

    def _say(self, what: str, level: int, message: str) -> None:
        """Log a change of situation once, not at every reading."""
        if what != self._said:
            logger.log(level, "shop catalogue: %s", message)
        self._said = what

    async def run(self) -> None:
        """Read forever. After a failure, try again after 1, 2, 4... minutes at most."""
        every = self._settings.read_every
        if self.age is not None:
            await asyncio.sleep(max(0.0, every - self.age))
        failures = 0
        while True:
            try:
                done = await self.refresh()
            except Exception:
                logger.exception("shop catalogue: reading failed")
                done = False
            failures = 0 if done else failures + 1
            wait = every if done or self._said == "not published" else 60 * 2 ** min(failures - 1, 9)
            await asyncio.sleep(min(every, wait))
