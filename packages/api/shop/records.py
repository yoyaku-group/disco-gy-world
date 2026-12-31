"""Cleaning of what the shop sends. Nothing reaches a visitor unchecked."""

import html
import json
import os
from functools import lru_cache
from pathlib import Path
import re
from urllib.parse import urlsplit

from .config import ShopSettings
from .styles import genres_of
from .text import compact

STATES = ("buy", "reserve", "preorder", "soon", "sold_out", "unavailable")
REASONS = (
    "sold_out", "held", "hidden", "no_price", "reserve", "preorder", "soon", "not_purchasable",
)
# Real references hold spaces and / : # + . _ -, and letters such as Ø.
_SKU = re.compile(r"[^\W_][\w .+#:/&()-]{0,63}")
# "&amp;" is decoded, "R&reg" is a name: only what ends with ";" is an entity.
_ENTITY = re.compile(r"&#?\w{1,32};")
# Half of an emoji: JSON can carry it, UTF-8 cannot.
BROKEN = re.compile("[\ud800-\udfff]")
# Marks that nobody sees: two names that look the same must be the same name.
_UNSEEN = re.compile("[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def track_keys(row: dict) -> dict[str, str]:
    """Only public identity keys shared by a physical track and its preview."""
    return {key: str(row[key]) for key in ("edition_track_id", "track_id")
            if type(row.get(key)) in (str, int) and re.fullmatch(r"[\w:.-]{1,96}", str(row[key]))}


def valid_sku(value: object) -> bool:
    return isinstance(value, str) and ".." not in value and bool(_SKU.fullmatch(value))


def plain_text(value: object) -> str:
    """Plain text on one line. The shop stores some names as "Drum &amp; Bass"."""
    if not isinstance(value, str):
        return ""
    text = _ENTITY.sub(lambda entity: html.unescape(entity[0]), value)
    return " ".join(_UNSEEN.sub("", BROKEN.sub("", text)).split())[:300]


def _texts(value: object) -> list:
    return [t for t in map(plain_text, value) if t][:20] if isinstance(value, list) else []


def _price(value: object) -> dict | None:
    if not isinstance(value, dict):
        return None
    amount, currency = value.get("amount_minor"), value.get("currency")
    if type(amount) is not int or amount <= 0:
        return None
    if not (isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency)):
        return None
    return {"amount_minor": amount, "currency": currency}


def _shop_url(value: object, settings: ShopSettings) -> str | None:
    """The address if it belongs to the shop itself, else None."""
    if not isinstance(value, str) or len(value) > 1000 or BROKEN.search(value):
        return None
    try:
        parts = urlsplit(value)
    except ValueError:
        return None
    return value if f"{parts.scheme}://{parts.netloc}" == settings.base_url else None


def judgement(item: dict) -> dict:
    """State and price of a record; "buy" is never announced without a price."""
    state = item.get("state")
    if state not in STATES:
        state = "unavailable"
    price = _price(item.get("price"))
    if state == "buy" and price is None:
        state = "unavailable"
    return {"state": state, "price": price}


# Listed with an artist, a label and styles like a record, and still not one: checked by hand.
NOT_RECORDS = frozenset({
    "CYN080",  # a T-shirt sold with tracks
})


def is_music(record: dict) -> bool:
    """A record, not something else. The shop lists its slipmats, T-shirts, gift cards and
    supplies with the records. Most have no style of music and no excerpt, at most the style
    "Merchandising". A record also has an artist, a label or an excerpt."""
    if record["sku"] in NOT_RECORDS:
        return False
    if not (record["artists"] or record["labels"] or record["has_audio"]):
        return False
    return record["has_audio"] or any(compact(s) != "merchandising" for s in record["styles"])


@lru_cache(maxsize=1)
def _edition_links(path):
    if not path:
        return {}
    try:
        index = json.loads(Path(path).read_text(encoding="utf-8"))
        return index if isinstance(index, dict) else {}
    except (OSError, ValueError):
        return {}


def clean_record(item: object, settings: ShopSettings) -> dict | None:
    """A Record of the contract, or None when the item cannot be identified."""
    if not isinstance(item, dict):
        return None
    record_id, sku = item.get("id"), item.get("sku")
    if type(record_id) is not int or record_id <= 0 or not valid_sku(sku):
        return None
    # Older shop exports lack edition fields. Never import prices, audio or state from a sidecar.
    if "discogs_id" not in item:
        extra = _edition_links(os.environ.get("WORLD_EDITION_LINKS")).get(str(record_id))
        if isinstance(extra, dict) and extra.get("sku") == sku:
            item = {**{k: extra[k] for k in ("year", "bpm", "camelot", "discogs_id") if k in extra}, **item}
    styles = _texts(item.get("styles"))
    image = item.get("image") if isinstance(item.get("image"), dict) else {}
    added_at = item.get("added_at")
    return {
        "id": record_id,
        **{key: item[key] for key, low, high in (
            ("discogs_id", 1, 2**31-1), ("year", 1000, 2100), ("bpm", 60, 200))
           if type(item.get(key)) is int and low <= item[key] <= high},
        **({"camelot": plain_text(item["camelot"])} if item.get("camelot") else {}),
        "sku": sku,
        "title": plain_text(item.get("title")) or sku,
        "artists": _texts(item.get("artists")),
        "labels": _texts(item.get("labels")),
        "format": plain_text(item.get("format")),
        "styles": styles,
        "genres": genres_of(styles),
        **judgement(item),
        "url": _shop_url(item.get("url"), settings) or settings.base_url + "/",
        "image": {
            "thumb": _shop_url(image.get("thumb"), settings),
            "large": _shop_url(image.get("large"), settings),
        },
        "added_at": added_at
        if isinstance(added_at, str) and _DATE.fullmatch(added_at) else None,
        "has_audio": item.get("has_audio") is True,
    }
