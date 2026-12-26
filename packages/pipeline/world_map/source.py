"""Read the folder of CSV files. Only the shape of the files is judged here, not what they say."""

import csv
import io
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

COLUMNS = {
    "families.csv": ("id", "name", "hue", "order", "text"),
    "genres.csv": ("slug", "name", "family", "year", "period", "birthplace", "also", "discogs_styles",
                   "shop_styles", "evidence", "text", "text_sources"),
    "links.csv": ("from", "to", "year", "reason", "evidence"),
    "moved.csv": ("old_slug", "new_slug", "why"),
    "shop_styles.csv": ("style_slug", "genres", "use"),
    "records.csv": ("genre", "order", "artist", "title", "label", "year", "discogs_id", "video", "why", "evidence"),
    "walks.csv": ("walk_id", "walk_title", "walk_text", "order", "genre", "note"),
    "cities.csv": ("id", "name", "country", "lat", "lng", "genres", "period", "text", "sources"),
    "city_links.csv": ("from", "to", "year", "genre", "reason", "evidence"),
}
# What the CSV files answer to: the addresses the site had before, the styles the shop uses.
REFERENCE = {
    "old_slugs.csv": ("slug",),
    "shop_styles.csv": ("slug", "name", "records"),
}


@dataclass
class Problems:
    """Everything found wrong, so that one run is enough to correct a whole folder."""

    errors: list = field(default_factory=list)      # the map is refused
    remarks: list = field(default_factory=list)     # the map is built, but the plan says otherwise
    unread: set = field(default_factory=set)        # files that could not be read, or not to their end

    def refuse(self, place: str, text: str) -> None:
        self.errors.append(f"{place}: {text}")

    def cannot_read(self, file: str, text: str, line: int | None = None) -> None:
        """What only this file could prove wrong is not judged: the rest still is."""
        self.unread.add(file)
        self.refuse(file if line is None else f"{file} line {line}", text)

    def remark(self, place: str, text: str) -> None:
        self.remarks.append(f"{place}: {text}")


@dataclass(frozen=True)
class Row:
    file: str
    line: int
    cells: dict

    def __getitem__(self, column: str) -> str:
        return self.cells[column]

    @property
    def place(self) -> str:
        return f"{self.file} line {self.line}"


def clean(text: str) -> str:
    """One line, single spaces, one way to write an accent."""
    return " ".join(unicodedata.normalize("NFC", text).split())


def read_table(path: Path, columns: tuple, problems: Problems) -> list:
    """The rows of one file. A row that cannot be read is reported and left out."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        problems.cannot_read(path.name, "the file is missing")
        return []
    except UnicodeDecodeError as error:
        problems.cannot_read(path.name, f"not UTF-8 (byte {error.start}): save it again as UTF-8")
        return []
    except OSError as error:
        problems.cannot_read(path.name, f"the file cannot be opened ({error.strerror})")
        return []
    lines = csv.reader(io.StringIO(text, newline=""), strict=True)
    rows, start, before = [], 1, len(problems.errors)
    try:
        header = [clean(name) for name in next(lines, [])]
        lacking = [name for name in columns if name not in header]
        if lacking:
            problems.cannot_read(path.name, f"column missing: {', '.join(lacking)}. "
                                            f"The first line must be: {','.join(columns)}")
            return []
        if len(set(header)) < len(header):
            problems.cannot_read(path.name, "two columns have the same name")
            return []
        more = [name for name in header if name not in columns]
        if more:
            problems.remark(path.name, f"column not used: {', '.join(name or '(no name)' for name in more)}")
        start = lines.line_num + 1
        for cells in lines:
            line, start = start, lines.line_num + 1
            if not any(cell.strip() for cell in cells):
                continue
            if len(cells) != len(header):
                problems.refuse(f"{path.name} line {line}",
                                f"{len(cells)} cells, the first line has {len(header)}. "
                                'A text that holds a comma needs quotes: "a, b"')
                continue
            rows.append(Row(path.name, line, dict(zip(header, map(clean, cells)))))
    except csv.Error as error:
        problems.cannot_read(path.name, f"not readable as CSV ({error}). Is a quote missing?", start)
    if not rows and len(problems.errors) == before:
        problems.cannot_read(path.name, "no line under the header")
    return rows


def read_folder(folder: Path, tables: dict, problems: Problems) -> dict:
    return {name: read_table(Path(folder) / name, columns, problems) for name, columns in tables.items()}
