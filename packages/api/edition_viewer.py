"""Public physical object contract. No shop dependency or credentialed upstream.

The optional directory alongside the read-only archive holds sighted decisions
for the pilot and a local image socket. Without it an edition still has a
useful, price-free identity and release videos. Never borrow another pressing.
"""
import json
from pathlib import Path
from typing import Literal

import httpx
from fastapi import HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import settings

MAX_FILE = 2 * 1024 * 1024
MAX_EDITIONS = 25
KEY = r"^[0-9a-z-]{1,32}$"


class Public(BaseModel):
    # Positive field lists apply recursively, including evidence and tracks.
    model_config = ConfigDict(strict=True, extra="ignore", allow_inf_nan=False)


class Rim(Public):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)


class Aperture(Public):
    shape: Literal["circle"]
    cx: float = Field(ge=0, le=1)
    cy: float = Field(ge=0, le=1)
    d: float = Field(gt=0, le=1)


class Printed(Public):
    letter: str | None = Field(default=None, pattern=r"^[A-H]$")
    titles: list[str] = Field(default_factory=list, max_length=50)


class Scan(Public):
    key: str = Field(pattern=KEY)
    role: Literal["sleeve_front", "sleeve_back", "die_cut", "label", "mockup", "disc_photo", "gallery"]
    order: int = Field(ge=0, le=100)
    print: Printed | None = None
    aperture: Aperture | None = None
    frame: Rim | None = None
    window: Literal["eight_point"] | None = None


class Track(Public):
    position: str = ""
    title: str
    duration: str | None = None
    artist: str | None = None


class Miniature(Public):
    # Projected with the canonical mesh dimensions, relative to a jacket.
    key: str = Field(pattern=KEY)
    disc: float = Field(gt=0, le=1)
    label: float = Field(gt=0, lt=1)
    spindle: float = Field(gt=0, lt=1)


class Reviewed(Public):
    title: str
    diameter: Literal["7", "10", "12"]
    disc_count: int = Field(ge=1, le=4)
    large_spindle: bool = False
    tracklist: list[Track] = Field(max_length=200)
    images: list[Scan] = Field(max_length=40)
    miniature: Miniature | None = None


def directory() -> Path:
    return settings.database("world-archive.db", "WORLD_ARCHIVE").parent / "3discogs"


def pilot() -> dict[int, Reviewed]:
    try:
        with (directory() / "editions.json").open("rb") as f:
            data = json.loads(f.read(256 * 1024))
        if not isinstance(data, dict) or len(data) > MAX_EDITIONS:
            return {}
    except (OSError, ValueError):
        return {}
    editions = {}
    for key, raw in data.items():
        if not key.isascii() or not key.isdecimal() or len(key) > 10 or not 1 <= int(key) < 2**31:
            continue
        try:
            reviewed = Reviewed.model_validate(raw)
        except ValidationError:
            continue
        mini = reviewed.miniature
        if mini and (mini.spindle >= mini.label or not any(
                s.key == mini.key and s.role in ("label", "sleeve_front", "die_cut") for s in reviewed.images)):
            continue
        if len({s.key for s in reviewed.images}) == len(reviewed.images):
            editions[int(key)] = reviewed
    return editions


def matched(item, index):
    viewed = index.get(item["id"])
    if viewed and item["format"] == "Vinyl" and viewed.title == item["title"]:
        return viewed
    return None


def viewer(item, index):
    release = item["id"]
    result = {
        "schema": "3discogs/v1", "release_id": release,
        **{field: item[field] for field in ("format", "artist", "title", "catno", "label", "year", "country")},
        "videos": [{"id": v["id"], "title": v["title"]} for v in item["videos"]],
        "tracklist": [], "images": [],
    }
    reviewed = matched(item, index)
    if reviewed:
        result.update(reviewed.model_dump(exclude_none=True))
        for scan in result["images"]:
            scan["src"] = f"/api/v1/releases/{release}/viewer/scans/{scan['key']}"
    return result


def read_scan(release, key):
    # A local socket only. No user-supplied URL, redirection or header forwarding.
    transport = httpx.HTTPTransport(uds=str(directory() / "scans.sock"), retries=0)
    try:
        with httpx.Client(transport=transport, timeout=9, trust_env=False) as client:
            with client.stream("GET", f"http://127.0.0.1/{release}/{key}") as result:
                if result.status_code != 200 or result.headers.get("content-type") != "image/jpeg":
                    raise ValueError
                size = int(result.headers.get("content-length", "0"))
                if not 0 < size <= MAX_FILE:
                    raise ValueError
                image = bytearray()
                for chunk in result.iter_raw():
                    if len(image) + len(chunk) > size:
                        raise ValueError
                    image.extend(chunk)
                if len(image) != size or not image.startswith(b"\xff\xd8\xff") or not image.endswith(b"\xff\xd9"):
                    raise ValueError
                return Response(bytes(image), media_type="image/jpeg", headers={
                    "Cache-Control": "private, max-age=900", "X-Content-Type-Options": "nosniff",
                })
    except (ValueError, httpx.HTTPError, OSError):
        raise HTTPException(503, "Scan temporarily unavailable", headers={"Cache-Control": "no-store"}) from None
