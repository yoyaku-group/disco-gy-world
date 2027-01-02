"""The picture of a record: the still of one of its own videos, as a square.

The people who put these records on YouTube mostly film or scan the label or the sleeve. A
round label comes back in the middle of a black record, anything else fills the square. Some
videos are a film of the singer instead: `or` names the other videos of the record, and the
first one with the shape of a label or of a sleeve is taken. The visitor only talks to this site: Google hears nothing before a video is asked for.
A picture is kept for thirty days at most, then asked for again.
"""

import io
import logging
import os
import statistics
import tempfile
import threading
import time
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi import Path as InPath
from PIL import Image, ImageChops, ImageDraw

from . import settings
from .limits import limited, turn

LOG = logging.getLogger(__name__)
HOST = "https://i.ytimg.com"  # the only one: an address never comes from the visitor
NAMES = ("hq720", "hqdefault")  # the first is missing for old videos
SIZE = 400
SQUARE = 1.16  # longer than that for its height, a still is a film, not a label or a sleeve
LABEL = 0.66  # of the record: larger than life, so that it can be read
DAY = 24 * 60 * 60
KEPT, MISSING = 30 * DAY, DAY
MAX_BYTES = 1024 * 1024
MAX_FILES, SWEEP = 60_000, 500  # about 1.5 GB; the oldest go first, looked at now and then
TOLERANCE = 42  # how far a colour may be from the ground around a label and still be ground

router = APIRouter(prefix="/api/v1", tags=["World"], dependencies=[Depends(limited("pictures"))])
Video = Annotated[str, InPath(pattern=r"^[A-Za-z0-9_-]{11}$")]
# The other videos of the same record, at most three.
Others = Annotated[str | None, Query(alias="or", pattern=r"^[A-Za-z0-9_-]{11}(,[A-Za-z0-9_-]{11}){0,2}$")]
_client: httpx.Client | None = None
_lock = threading.Lock()
_written = 0


def client() -> httpx.Client:
    global _client
    with _lock:
        if _client is None:
            _client = httpx.Client(timeout=6, follow_redirects=False)
        return _client


def download(video: str) -> bytes | None:
    """The still, or None when YouTube has none. Raises httpx.HTTPError when it does not answer."""
    for name in NAMES:
        with client().stream("GET", f"{HOST}/vi/{video}/{name}.jpg") as answer:
            if answer.status_code == 404:
                continue
            answer.raise_for_status()
            data = bytearray()
            for chunk in answer.iter_bytes():
                data += chunk
                if len(data) > MAX_BYTES:
                    return None
            return bytes(data)
    return None


def _distance(a, b) -> int:
    return max(abs(x - y) for x, y in zip(a, b, strict=True))


def _without_ground(image: Image.Image) -> Image.Image:
    """Cut the plain bands around the picture away, when there are any."""
    w, h = image.size
    corners = [image.getpixel(at) for at in ((3, 3), (w - 4, 3), (3, h - 4), (w - 4, h - 4))]
    if any(_distance(corners[0], other) > TOLERANCE for other in corners[1:]):
        return image
    ground = tuple(int(statistics.median(c[i] for c in corners)) for i in range(3))
    apart = ImageChops.difference(image, Image.new("RGB", image.size, ground))
    mask = Image.merge("RGB", apart.split()).convert("L").point(lambda v: 255 if v > 24 else 0)
    # Lines with a few stray points are ground too: JPEG leaves some around every edge.
    small = mask.resize((max(1, w // 4), max(1, h // 4)), Image.Resampling.BOX).point(lambda v: 255 if v > 90 else 0)
    box = small.getbbox()
    if not box:
        return image
    left, top, right, bottom = (4 * v for v in box)
    right, bottom = min(w, right), min(h, bottom)
    if right - left < w / 5 or bottom - top < h / 3:  # a line of text, not a picture
        return image
    return image.crop((left, top, right, bottom))


def _is_round(square: Image.Image) -> bool:
    """A label lies on a plain ground: the four corners are alike, the rim is not."""
    small = square.resize((64, 64), Image.Resampling.BOX)
    corners = [small.getpixel(at) for at in
               ((2, 2), (61, 2), (2, 61), (61, 61), (5, 3), (58, 3), (3, 58), (60, 58))]
    if any(_distance(corners[0], other) > TOLERANCE for other in corners[1:]):
        return False
    # Inside the circle, close to its edge, in twelve directions.
    rim = [small.getpixel((round(31.5 + 27 * x), round(31.5 + 27 * y))) for x, y in (
        (1, 0), (.87, .5), (.5, .87), (0, 1), (-.5, .87), (-.87, .5),
        (-1, 0), (-.87, -.5), (-.5, -.87), (0, -1), (.5, -.87), (.87, -.5))]
    return sum(_distance(corners[0], point) > TOLERANCE for point in rim) >= 11


def _record(label: Image.Image) -> Image.Image:
    """The label in the middle of a black record."""
    big = SIZE * 2  # drawn twice as large: the edges come out smooth
    record = Image.new("RGB", (big, big), (16, 20, 24))
    pen = ImageDraw.Draw(record)
    pen.ellipse((8, 8, big - 8, big - 8), fill=(5, 6, 8))
    inner = int(big * LABEL / 2)
    for i, r in enumerate(range(inner + 14, big // 2 - 14, 7)):
        shade = 24 if i % 5 else 38
        pen.ellipse((big // 2 - r, big // 2 - r, big // 2 + r, big // 2 + r), outline=(shade, shade + 3, shade + 6), width=2)
    side = 2 * inner
    mask = Image.new("L", (side, side), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, side - 1, side - 1), fill=255)
    # A little inside the rim: what was around the label stays out.
    edge = round(label.width * .012)
    disc = label.crop((edge, edge, label.width - edge, label.height - edge)).resize((side, side), Image.Resampling.LANCZOS)
    record.paste(disc, (big // 2 - inner, big // 2 - inner), mask)
    return record.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def draw(still: bytes) -> tuple[bytes, bool]:
    """WebP of the square, and whether it has the shape of a label or of a sleeve. Raises OSError for what is not a picture."""
    with Image.open(io.BytesIO(still), formats=("JPEG", "WEBP")) as opened:
        if opened.width > 2000 or opened.height > 2000 or min(opened.size) < 90:
            raise OSError("unexpected size")
        image = opened.convert("RGB")
    image = _without_ground(image)
    w, h = image.size
    side = min(w, h)
    square = image.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2))
    label = max(w, h) / side < 1.12 and _is_round(square)
    picture = _record(square) if label else square.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=80, method=4)
    return out.getvalue(), max(w, h) / side < SQUARE


def folder() -> Path:
    return settings.database("pictures", "WORLD_PICTURES")


def _sweep(root: Path) -> None:
    """Too old, or one of too many: gone."""
    files = []
    for path in root.glob("*/*.webp"):
        try:
            files.append((path.stat().st_mtime, path))
        except OSError:
            continue
    files.sort(reverse=True)
    oldest = time.time() - KEPT
    for i, (written, path) in enumerate(files):
        if i >= MAX_FILES or written < oldest:
            path.unlink(missing_ok=True)


def _keep(path: Path, data: bytes) -> None:
    """A full disk costs a second download, never the answer."""
    global _written
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".tmp", delete=False) as file:
            half = Path(file.name)
            try:
                file.write(data)
                file.flush()
                os.replace(half, path)
            except OSError:
                half.unlink(missing_ok=True)
                raise
        with _lock:
            _written += 1
            due = _written % SWEEP == 0
        if due:
            _sweep(path.parents[1])
    except OSError:
        LOG.warning("A picture could not be kept")


def _kept(path: Path) -> bytes | None:
    """The bytes; empty for a video that had no still a short while ago."""
    try:
        age = time.time() - path.stat().st_mtime
        data = path.read_bytes()
    except OSError:
        return None
    return data if age < (KEPT if data else MISSING) else None


def _looked_up(video: str) -> tuple[bytes, bool] | None:
    """What is kept of a video: its picture, and whether that one shows the record."""
    for shows, path in _paths(video).items():
        data = _kept(path)
        if data is not None:
            return data, shows
    return None


def _paths(video: str) -> dict[bool, Path]:
    base = folder() / video[:2].lower()
    return {True: base / f"{video}.record.webp", False: base / f"{video}.film.webp"}


def _made(video: str) -> tuple[bytes, bool]:
    try:
        still = download(video)
        data, shows = draw(still) if still else (b"", False)
    except (OSError, ValueError):
        data, shows = b"", False
    _keep(_paths(video)[shows], data)
    return data, shows


def _choose(videos: list[str], ask: bool) -> bytes | None:
    """The first picture that shows the record, else the first picture. None: one has to be asked for."""
    other = b""
    for video in videos:
        found = _looked_up(video)
        if found is None:
            if not ask:
                return None
            found = _made(video)
        data, shows = found
        if shows:
            return data
        other = other or data
    return other


def _answer(data: bytes) -> Response:
    if not data:
        raise HTTPException(404, "No picture", headers={"Cache-Control": "public, max-age=3600"})
    return Response(data, media_type="image/webp", headers={
        "Cache-Control": "public, max-age=604800", "X-Content-Type-Options": "nosniff"})


@router.get("/pictures/{video}.webp", response_class=Response)
def picture(video: Video, request: Request, others: Others = None):
    videos = list(dict.fromkeys([video, *(others.split(",") if others else ())]))
    data = _choose(videos, ask=False)
    if data is None:
        with turn("pictures", request):
            try:
                data = _choose(videos, ask=True)  # some may have come while this one waited
            except httpx.HTTPError as error:
                raise HTTPException(503, "Picture not available now", headers={"Retry-After": "30", "Cache-Control": "no-store"}) from error
    return _answer(data)
