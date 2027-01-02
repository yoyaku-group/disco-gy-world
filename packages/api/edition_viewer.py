"""Public physical object contract. No shop dependency or credentialed upstream.

The optional directory alongside the read-only archive holds sighted decisions
for the pilot and a local image socket. Without it an edition still has a
useful, price-free identity and release videos. Never borrow another pressing.
"""
import asyncio
from collections import Counter
from functools import lru_cache
import json
import re
import logging
from pathlib import Path
import ssl
from typing import Annotated, Literal

import httpx
from fastapi import HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from . import settings

MAX_FILE = 2 * 1024 * 1024
MAX_INDEX = 512 * 1024
SCAN_DEADLINE = 10
# httpx prepares a TLS context even for plain HTTP on a Unix socket.
# Never read the CA bundle on the event loop for each thumbnail.
_CONTEXT = ssl.create_default_context()
LOG = logging.getLogger(__name__)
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


class PrintedTrack(Public):
    position: str = Field(pattern=r"^[1-9][0-9]{0,2}$")
    title: str = Field(min_length=1, max_length=400)


class Package(Public):
    # Keep a conflicting transcription separate, without audio, durations or
    # any reference to another pressing. The key must point at this case.
    key: str = Field(pattern=KEY)
    tracklist: list[PrintedTrack] = Field(min_length=1, max_length=200)


class TrackVideo(Public):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{11}$")
    title: str = Field(min_length=1, max_length=240)
    track_title: str = Field(min_length=1, max_length=400)
    suggested: bool = False


Position = Annotated[str, Field(pattern=r"^[A-H](?:[1-9][0-9]?)?$")]


class Reviewed(Public):
    title: str
    # Older archive snapshots retain only the style column. Keep the
    # independently verified broad genres with the exact physical edition.
    genres: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(default_factory=list, max_length=16)
    format: Literal["Vinyl", "CD"] = "Vinyl"
    variant: Literal["Promo", "LP", "Limited Edition"] | None = None
    diameter: Literal["7", "10", "12"] | None = None
    disc_count: int = Field(ge=1, le=4)
    large_spindle: bool = False
    tracklist: list[Track] = Field(max_length=200)
    track_videos: dict[Position, TrackVideo] = Field(default_factory=dict, max_length=200, exclude=True)
    unavailable_videos: list[Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{11}$")]] = Field(
        default_factory=list, max_length=200, exclude=True)
    images: list[Scan] = Field(max_length=40)
    miniature: Miniature | None = None
    package: Package | None = None

    @field_validator("unavailable_videos", mode="before")
    @classmethod
    def valid_unavailable(cls, value):
        if not isinstance(value, list):
            return []
        return [v for v in value[:200] if isinstance(v, str) and re.fullmatch(r"[a-zA-Z0-9_-]{11}", v)]

    @field_validator("track_videos", mode="wrap")
    @classmethod
    def valid_links(cls, value, handler):
        try:
            return handler(value)
        except ValidationError:
            # A broken optional decision must never hide the physical object.
            return {}

    @model_validator(mode="after")
    def consistent_medium(self):
        if self.format == "Vinyl":
            # LP is sometimes the only size description in the catalogue.
            if self.package or (not self.diameter and self.variant != "LP"):
                raise ValueError("unverified vinyl dimensions or packaging")
            return self
        if (self.diameter or self.large_spindle or self.miniature or self.variant == "LP"
                or self.disc_count != 1 or not self.tracklist or not self.images):
            raise ValueError("expected a single CD without vinyl geometry")
        roles = [s.role for s in self.images]
        if roles.count("sleeve_front") != 1 or roles.count("sleeve_back") > 1:
            raise ValueError("ambiguous CD case panels")
        for scan in self.images:
            if (scan.role not in ("sleeve_front", "sleeve_back", "gallery")
                    or scan.print or scan.aperture or scan.window or scan.frame):
                raise ValueError("expected a case or gallery photo")
        if self.package and not any(s.role == "sleeve_back" and s.key == self.package.key for s in self.images):
            raise ValueError("missing printed source")
        for tracks in [self.tracklist, self.package.tracklist if self.package else []]:
            if any(track.position != str(i) for i, track in enumerate(tracks, 1)):
                raise ValueError("ambiguous CD positions")
        return self


def directory() -> Path:
    return settings.database("world-archive.db", "WORLD_ARCHIVE").parent / "3discogs"


def pilot() -> dict[int, Reviewed]:
    path = directory() / "editions.json"
    try:
        st = path.stat()
        return _load(path, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
    except FileNotFoundError:
        return {}  # Optional for installations without a reviewed pilot.
    except OSError:
        LOG.warning("DiscoVision index not accessible")
        return {}


@lru_cache(maxsize=1)
def _load(path, inode, size, modified, changed):
    # Keyed on the file identity and revision. A rollout or rollback takes
    # effect immediately. Per-request responses never mutate the index.
    try:
        with path.open("rb") as f:
            raw_bytes = f.read(MAX_INDEX + 1)
        if len(raw_bytes) > MAX_INDEX:
            LOG.warning("DiscoVision index exceeds %d bytes", MAX_INDEX)
            return {}
        data = json.loads(raw_bytes)
        if not isinstance(data, dict) or len(data) > MAX_EDITIONS:
            LOG.warning("DiscoVision index must contain at most %d editions", MAX_EDITIONS)
            return {}
    except (ValueError, RecursionError):
        LOG.warning("DiscoVision index unreadable or malformed")
        return {}
    editions = {}
    for key, raw in data.items():
        if not key.isascii() or not key.isdecimal() or key.startswith("0") or len(key) > 10 or not 1 <= int(key) < 2**31:
            LOG.warning("DiscoVision index contains an invalid release ID")
            continue
        try:
            reviewed = Reviewed.model_validate(raw)
        except ValidationError:
            LOG.warning("DiscoVision fields rejected for release %s", key)
            continue
        if raw.get("track_videos") and not reviewed.track_videos:
            LOG.warning("Invalid DiscoVision video links for release %s", key)
        mini = reviewed.miniature
        if mini and (mini.spindle >= mini.label or not any(
                s.key == mini.key and s.role in ("label", "sleeve_front", "die_cut") for s in reviewed.images)):
            LOG.warning("Invalid miniature for release %s", key)
            continue
        if len({s.key for s in reviewed.images}) == len(reviewed.images):
            editions[int(key)] = reviewed
        else:
            LOG.warning("Duplicate scan keys for release %s", key)
    return editions


@lru_cache(maxsize=256)
def report_mismatch(release: int):
    LOG.warning("DiscoVision title or format mismatch on release %s", release)


def matched(item, index):
    viewed = index.get(item["id"])
    if viewed and item["format"] == viewed.format and viewed.title == item["title"]:
        return viewed
    if viewed:
        report_mismatch(item["id"])
    return None


@lru_cache(maxsize=256)
def report_unlinked(release: int, positions: tuple[str, ...]):
    # Avoid logging once per visitor. Only validated slot names enter the log.
    LOG.warning("Review DiscoVision video links for release %s at %s", release, ", ".join(positions))


def available_videos(videos, reviewed):
    """Apply only the matched pressing's explicit exclusions. Preserve archive order."""
    if not reviewed or not reviewed.unavailable_videos:
        return videos
    skipped = set(reviewed.unavailable_videos)
    return [video for video in videos if video["id"] not in skipped]


def bind_videos(result, reviewed):
    """Expose reviewed decisions only. Video order never establishes an association."""
    links = reviewed.track_videos
    if not links or reviewed.format != "Vinyl":
        return

    def slot(position):
        name = position.strip().upper()
        return name + "1" if len(name) == 1 else name

    positions = Counter(slot(row["position"]) for row in result["tracklist"])
    claims = Counter(slot(position) for position in links)
    uses = Counter(video.id for video in links.values())
    archive = result["videos"].copy()
    unlinked = set(links)
    for row in result["tracklist"]:
        pos = row["position"]
        video = links.get(pos)
        if (not video or video.id in reviewed.unavailable_videos
                or video.track_title != row["title"] or uses[video.id] != 1
                or positions[slot(pos)] != 1 or claims[slot(pos)] != 1
                or ord(pos[0]) - ord("A") >= 2 * reviewed.disc_count or not video.title.strip()):
            continue
        # A reviewed proxy result can fill an empty archive. A disagreement
        # with an existing list requires fresh review of that exact pressing.
        if archive:
            matches = [v for v in archive if v["id"] == video.id]
            if len(matches) != 1 or " ".join(matches[0]["title"].split()) != video.title:
                continue
        else:
            result["videos"].append({"id": video.id, "title": video.title})
        row["suggested_video_id" if video.suggested else "video_id"] = video.id
        unlinked.discard(pos)
    if unlinked:
        report_unlinked(result["release_id"], tuple(sorted(unlinked)))


def viewer(item, index):
    release = item["id"]
    result = {
        "schema": "3discogs/v1", "release_id": release,
        **{field: item[field] for field in ("format", "artist", "title", "catno", "label", "year", "country")},
        "genres": [], "styles": item["styles"],
        "videos": [{"id": v["id"], "title": v["title"]} for v in item["videos"]],
        "tracklist": [], "images": [],
    }
    reviewed = matched(item, index)
    if reviewed:
        exclude = {"large_spindle"} if reviewed.format == "CD" else set()
        result.update(reviewed.model_dump(exclude_none=True, exclude=exclude))
        # Check links against the original archive. Removing the last broken
        # clip must not turn a conflicting list into an empty-archive fallback.
        bind_videos(result, reviewed)
        result["videos"] = available_videos(result["videos"], reviewed)
        if reviewed.package:
            def titles(tracks):
                return {t.position: " ".join(t.title.casefold().replace("’", "'").split()) for t in tracks}
            database = titles(reviewed.tracklist)
            printed = titles(reviewed.package.tracklist)
            result["package"]["differences"] = [
                pos for pos in sorted(printed.keys() | database.keys(), key=int)
                if printed.get(pos) != database.get(pos)
            ]
        for scan in result["images"]:
            scan["src"] = f"/api/v1/releases/{release}/viewer/scans/{scan['key']}"
    return result


def detail_videos(item):
    """Only an originally empty archive can gain a new clip here."""
    if item["legacy"]:
        return item["videos"]
    index = pilot()
    if item["videos"]:
        return available_videos(item["videos"], matched(item, index))
    if item["id"] not in index:
        return []
    # Detail clients can play the first clip. Leave manual suggestions in the viewer.
    projection = viewer(item, index)
    confirmed = {track["video_id"] for track in projection["tracklist"] if "video_id" in track}
    return [clip for clip in projection["videos"] if clip["id"] in confirmed]


async def read_scan(release, key):
    # A local socket only. No user-supplied URL, redirection or header forwarding.
    transport = httpx.AsyncHTTPTransport(uds=str(directory() / "scans.sock"), verify=_CONTEXT,
                                         trust_env=False, retries=0)
    try:
        async with asyncio.timeout(SCAN_DEADLINE), httpx.AsyncClient(
            transport=transport, timeout=9, trust_env=False
        ) as client:
            async with client.stream("GET", f"http://127.0.0.1/{release}/{key}") as result:
                if result.status_code != 200 or result.headers.get("content-type") != "image/jpeg":
                    raise ValueError
                size = int(result.headers.get("content-length", "0"))
                if not 0 < size <= MAX_FILE:
                    raise ValueError
                image = bytearray()
                async for chunk in result.aiter_raw():
                    if len(image) + len(chunk) > size:
                        raise ValueError
                    image.extend(chunk)
                if len(image) != size or not image.startswith(b"\xff\xd8\xff") or not image.endswith(b"\xff\xd9"):
                    raise ValueError
                return Response(bytes(image), media_type="image/jpeg", headers={
                    "Cache-Control": "private, max-age=900", "X-Content-Type-Options": "nosniff",
                })
    except (ValueError, httpx.HTTPError, OSError) as exc:
        LOG.warning("DiscoVision scan unavailable for %s/%s (%s)", release, key, type(exc).__name__)
        raise HTTPException(503, "Scan temporarily unavailable", headers={"Cache-Control": "no-store"}) from None
