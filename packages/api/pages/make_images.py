"""Draws the images that never change by themselves. Run by hand, needs Pillow:

    python -m packages.api.pages.make_images

- previews/*.png: one 1200x630 image per genre, shown when its page is shared.
  Run again when a genre is added, renamed, moved or gets another colour.
- packages/web/public/social-preview.png: the same map, for the site itself.
- packages/web/public/icons/*.png: from the drawing icons/icon-512.svg.
"""

import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont, PngImagePlugin

from ..map_data import GenreMap, read_map
from .routes import PREVIEWS, preview_file

PUBLIC = Path(__file__).resolve().parent.parent.parent / "web" / "public"
SIZE = (1200, 630)
INK, INK_2, GROUND, HAIR = "#14201d", "#46544f", "#f1f4f2", "#c3cdc8"
RINGS = ((58, 0.25), (44, 0.45), (30, 0.7), (16, 1))  # radius, strength of the colour
ZOOM = 2  # drawn larger, then reduced: smooth edges


def _font(size: float, weight: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(PUBLIC / "fonts" / "SpaceGrotesk-Variable.ttf", round(size * ZOOM))
    font.set_variation_by_axes([weight])
    return font


def _mix(colour: str | tuple, share: float) -> tuple:
    """The colour laid at `share` on the ground of the image."""
    rgb = ImageColor.getrgb(colour) if isinstance(colour, str) else colour
    pairs = zip(rgb, ImageColor.getrgb(GROUND))
    return tuple(round(a * share + b * (1 - share)) for a, b in pairs)


def _lines(words: list, font, width: float) -> list:
    lines = [""]
    for word in words:
        longer = f"{lines[-1]} {word}".strip()
        if lines[-1] and font.getlength(longer) > width:
            lines.append(word)
        else:
            lines[-1] = longer
    return lines


class Drawing:
    """All genres where the site puts them, in the right half of the image."""

    def __init__(self, world: GenreMap):
        self.genres, self.links = world.genres, world.links
        xs, zs = zip(*((g.x, g.z) for g in self.genres.values()))
        scale = 510 / max(max(xs) - min(xs), max(zs) - min(zs))
        middle = (max(xs) + min(xs)) / 2, (max(zs) + min(zs)) / 2
        self.at = {
            slug: ((890 + (g.x - middle[0]) * scale) * ZOOM,
                   (315 + (g.z - middle[1]) * scale) * ZOOM)
            for slug, g in self.genres.items()
        }

    def draw(self, title: str, below: str, chosen: str | None) -> Image.Image:
        image = Image.new("RGB", (SIZE[0] * ZOOM, SIZE[1] * ZOOM), GROUND)
        pen = ImageDraw.Draw(image)

        def disc(slug, radius, **how):
            x, y = self.at[slug]
            r = radius * ZOOM
            pen.ellipse((x - r, y - r, x + r, y + r), **how)

        for a, b in self.links:
            mine = chosen in (a, b)
            pen.line((*self.at[a], *self.at[b]), width=(3 if mine else 1) * ZOOM,
                     fill=INK if mine else HAIR)
        for slug, genre in self.genres.items():
            disc(slug, 6, fill=HAIR if chosen else genre.colour, outline=HAIR, width=ZOOM)
        if chosen:
            colour = self.genres[chosen].colour
            for radius, share in RINGS:
                disc(chosen, radius, fill=_mix(colour, share), outline=INK, width=ZOOM)
            disc(chosen, 4, fill=INK)

        size = 84
        while True:  # the largest size at which the name holds in three lines
            font = _font(size, 600)
            lines = _lines(title.replace("/", "/ ").split(), font, 520 * ZOOM)
            if len(lines) <= 3 and all(font.getlength(t) <= 520 * ZOOM for t in lines):
                break
            size -= 4
        y = (300 - size * 1.08 * len(lines) / 2) * ZOOM
        for line in lines:
            pen.text((64 * ZOOM, y), line, font=font, fill=INK)
            y += size * 1.08 * ZOOM
        pen.text((64 * ZOOM, y + 20 * ZOOM), below, font=_font(30, 400), fill=INK_2)
        pen.text((64 * ZOOM, 548 * ZOOM), "world.yoyaku.io", font=_font(28, 600), fill=INK)
        return image.resize(SIZE, Image.LANCZOS)


def _palette(colours: list) -> Image.Image:
    """The ground, and each colour in three strengths for the smooth edges."""
    shades = [ImageColor.getrgb(GROUND)] + [_mix(c, s) for c in colours for s in (1, 0.66, 0.33)]
    image = Image.new("P", (1, 1))
    image.putpalette([v for shade in shades for v in shade])
    return image


def _save(image: Image.Image, path: Path, colours: list, title: str | None = None) -> None:
    info = PngImagePlugin.PngInfo()
    if title:
        info.add_itxt("Title", title)  # lets the tests see an image that is out of date
    few = image.quantize(palette=_palette(colours), dither=Image.Dither.NONE)
    few.save(path, optimize=True, pnginfo=info)


def draw_icon(svg: Path, size: int, full: bool) -> Image.Image:
    """The rectangle and circles of the drawing. `full`: colour up to the corners,
    for the systems that cut the shape themselves."""
    root = ET.parse(svg).getroot()
    zoom = 4 * size / float(root.get("viewBox").split()[2])
    image = Image.new("RGBA", (4 * size, 4 * size), (0, 0, 0, 0))
    for shape in root:
        kind, a = shape.tag.split("}")[1], shape.attrib
        layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
        pen = ImageDraw.Draw(layer)
        fill = a["fill"] if a.get("fill") != "none" else None
        if kind == "rect":
            pen.rounded_rectangle((0, 0, *image.size), 0 if full else float(a["rx"]) * zoom, fill)
        else:
            width = float(a.get("stroke-width", 0)) * zoom
            r = float(a["r"]) * zoom + width / 2
            x, y = float(a["cx"]) * zoom, float(a["cy"]) * zoom
            pen.ellipse((x - r, y - r, x + r, y + r), fill, a.get("stroke"), round(width))
        opacity = float(a.get("opacity", 1))
        layer.putalpha(layer.getchannel("A").point(lambda v, o=opacity: round(v * o)))
        image.alpha_composite(layer)
    image = image.resize((size, size), Image.LANCZOS)
    return image.convert("RGB") if full else image


def main() -> None:
    drawing = Drawing(read_map(PUBLIC / "data"))
    PREVIEWS.mkdir(exist_ok=True)
    for old in PREVIEWS.glob("*.png"):
        old.unlink()
    for slug, genre in drawing.genres.items():
        _save(drawing.draw(genre.name, "On the map of electronic music", slug),
              PREVIEWS / preview_file(slug),
              [INK, INK_2, HAIR, *(_mix(genre.colour, s) for _, s in RINGS)], genre.name)
    _save(drawing.draw("DiscoWorld", "A map of electronic music", None),
          PUBLIC / "social-preview.png",
          [INK, INK_2, HAIR, *sorted({g.colour for g in drawing.genres.values()})])

    icons = PUBLIC / "icons"
    svg = icons / "icon-512.svg"
    for name, size, full in (
        ("apple-touch-icon", 180, True), ("icon-192", 192, False),
        ("icon-512", 512, False), ("icon-maskable-512", 512, True),
    ):
        draw_icon(svg, size, full).save(icons / f"{name}.png", optimize=True)


if __name__ == "__main__":
    main()
