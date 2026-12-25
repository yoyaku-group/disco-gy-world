"""Draw the map to look at it, with nothing but map.json. This is a check, not the look of the site."""

import shutil
import subprocess
import tempfile
from html import escape
from pathlib import Path

from .geometry import cells
from .layout import REACH

SCALE = 14      # pixels for one unit of the map


class NoBrowser(Exception):
    """A .png file needs one."""


def svg(drawn: dict) -> str:
    genres = drawn["genres"]
    points = [(g["x"], g["z"]) for g in genres]
    at = {g["slug"]: point for g, point in zip(genres, points)}
    hue = {f["id"]: f["hue"] for f in drawn["families"]}
    left, top = (min(p[axis] for p in points) - REACH - 1 for axis in (0, 1))
    width, height = (max(p[axis] for p in points) + REACH + 1 - start for axis, start in ((0, left), (1, top)))
    size = f'width="{width * SCALE:.0f}" height="{height * SCALE:.0f}"'
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" {size} viewBox="{left:.1f} {top:.1f} {width:.1f} {height:.1f}">',
             f'<rect x="{left:.1f}" y="{top:.1f}" width="{width:.1f}" height="{height:.1f}" fill="#eef3f6"/>',
             '<g font-family="sans-serif" text-anchor="middle">']
    for genre, cell in zip(genres, cells(points, REACH)):
        outline = " ".join(f"{x:.2f},{z:.2f}" for x, z in cell.outline)
        parts.append(f'<polygon points="{outline}" fill="hsl({hue[genre["family"]]},55%,84%)" stroke="#fff" '
                     'stroke-width=".08"/>')
    for link in drawn["links"]:
        (x1, z1), (x2, z2) = at[link["from"]], at[link["to"]]
        parts.append(f'<line x1="{x1}" y1="{z1}" x2="{x2}" y2="{z2}" stroke="#334" stroke-width=".09" opacity=".45"/>')
    for family in drawn["families"]:
        parts.append(f'<text x="{family["x"]}" y="{family["z"]}" font-size="2.6" font-weight="700" '
                     f'fill="hsl({family["hue"]},60%,30%)" opacity=".55">{escape(family["name"])}</text>')
    for genre, (x, z) in zip(genres, points):
        parts.append(f'<circle cx="{x}" cy="{z}" r="{0.45 + 0.3 * genre["size"]:.2f}" '
                     f'fill="hsl({hue[genre["family"]]},60%,45%)" stroke="#fff" stroke-width=".12"/>')
    for genre, (x, z) in zip(genres, points):
        parts.append(f'<text x="{x}" y="{z + 1.45 + 0.3 * genre["size"]:.2f}" font-size="1" fill="#112">'
                     f'{escape(genre["name"])}</text>')
    return "\n".join(parts) + "\n</g>\n</svg>\n"


def save(drawn: dict, path: Path) -> None:
    """An .svg file opens in any browser. A .png file needs a Chromium on this machine."""
    text = svg(drawn)
    if path.suffix != ".png":
        path.write_text(text, encoding="utf-8")
        return
    browser = _browser()
    if browser is None:
        raise NoBrowser("a .png picture needs Chromium, and none is here. Ask for an .svg file")
    width, height = (round(float(size)) for size in text.split('"')[3:6:2])
    with tempfile.TemporaryDirectory() as folder:
        page = Path(folder) / "map.svg"
        page.write_text(text, encoding="utf-8")
        subprocess.run([browser, "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
                        f"--user-data-dir={folder}/profile", f"--window-size={width},{height}",
                        f"--screenshot={path.resolve()}", page.as_uri()],
                       check=True, capture_output=True, timeout=120)


def _browser() -> str | None:
    """The one of the system, or the newest that Playwright has installed."""
    for name in ("chromium", "chromium-browser", "google-chrome"):
        if shutil.which(name):
            return name
    cache = Path.home() / ".cache" / "ms-playwright"
    found = [*cache.glob("chromium_headless_shell-*/*/*headless*shell"), *cache.glob("chromium-*/*/chrome")]
    return str(max(found, key=lambda path: path.parts[len(cache.parts)].rsplit("-", 1)[-1])) if found else None
