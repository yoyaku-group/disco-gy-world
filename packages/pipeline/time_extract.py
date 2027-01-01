"""The monthly release file of Discogs (CC0), one line per release, for time_map.py.

    python -m packages.pipeline.time_extract discogs_YYYYMMDD_releases.xml.gz DIR

"-" reads the file from the standard input, so that its 11 GB need no place on the disk.

The file comes from https://data.discogs.com; compare its sha256 with the one published
there first. It writes DIR/r00.tsv, DIR/r01.tsv ... with fourteen columns: release, master,
main release (1 or 0), year (0: unknown), country, genres, styles, formats, descriptions,
artists, title, label, catalogue number, videos (id~seconds~title). "|" stands between values.
"""

from __future__ import annotations

import html
import multiprocessing
import re
import subprocess
import sys
from pathlib import Path

WORKERS = 11
END = b"</release>"
VIDEOS = 12

ID = re.compile(rb'<release id="(\d+)"')
MASTER = re.compile(rb'<master_id is_main_release="(\w+)">(\d+)<')
YEAR = re.compile(rb"<released>(\d{4})")
COUNTRY = re.compile(rb"<country>(.*?)</country>", re.S)
GENRE = re.compile(rb"<genre>(.*?)</genre>", re.S)
STYLE = re.compile(rb"<style>(.*?)</style>", re.S)
FORMATS = re.compile(rb"<formats>(.*?)</formats>", re.S)
FORMAT = re.compile(rb'<format name="(.*?)"', re.S)
DESCRIPTION = re.compile(rb"<description>(.*?)</description>", re.S)
ARTISTS = re.compile(rb"<artists>(.*?)</artists>", re.S)
NAME = re.compile(rb"<name>(.*?)</name>", re.S)
TITLE = re.compile(rb"</artists><title>(.*?)</title>", re.S)
ANY_TITLE = re.compile(rb"<title>(.*?)</title>", re.S)
LABEL = re.compile(rb'<label name="(.*?)" catno="(.*?)"', re.S)
VIDEO = re.compile(
    rb'<video src="https?://www\.youtube\.com/watch\?v=([\w-]{11})" duration="(\d+)"[^>]*><title>(.*?)</title>', re.S)


def text(raw: bytes) -> str:
    return re.sub(r"\s+", " ", html.unescape(raw.decode("utf-8", "replace"))).strip()


def name(raw: bytes) -> str:
    """Discogs numbers the artists and labels that share a name: "Unknown (3)"."""
    return re.sub(r" \(\d+\)$", "", text(raw))


def first(pattern: re.Pattern, block: bytes) -> bytes:
    found = pattern.search(block)
    return found.group(1) if found else b""


def several(pattern: re.Pattern, block: bytes) -> str:
    return "|".join(text(value) for value in pattern.findall(block))


def video(found: tuple[bytes, bytes, bytes]) -> str:
    key, seconds, title = found
    return f"{key.decode()}~{seconds.decode()}~{text(title).replace('|', '/').replace('~', '-')[:90]}"


def line(block: bytes) -> str:
    master, label = MASTER.search(block), LABEL.search(block)
    formats = first(FORMATS, block)
    return "\t".join((
        ID.search(block).group(1).decode(),
        master.group(2).decode() if master else "0",
        "1" if master and master.group(1) == b"true" else "0",
        first(YEAR, block).decode() or "0",
        text(first(COUNTRY, block)),
        several(GENRE, block),
        several(STYLE, block),
        "|".join(dict.fromkeys(text(value) for value in FORMAT.findall(formats))),
        "|".join(text(value) for value in DESCRIPTION.findall(formats)[:5]),
        " / ".join(name(value) for value in NAME.findall(first(ARTISTS, block))[:3]),
        text(first(TITLE, block) or first(ANY_TITLE, block)),
        name(label.group(1)) if label else "",
        text(label.group(2)) if label else "",
        "|".join(map(video, VIDEO.findall(block)[:VIDEOS])),
    ))


def work(queue: multiprocessing.Queue, path: Path) -> None:
    written = unread = 0
    with path.open("w", encoding="utf-8") as out:
        while (piece := queue.get()) is not None:
            for block in piece.split(END):
                if b"<release id=" not in block:
                    continue
                try:
                    out.write(line(block) + "\n")
                    written += 1
                except (AttributeError, ValueError):
                    unread += 1
    print(f"{path.name}: {written:,} releases, {unread} not understood", flush=True)


def main() -> None:
    source, folder = sys.argv[1], Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    queue: multiprocessing.Queue = multiprocessing.Queue(40)
    workers = [multiprocessing.Process(target=work, args=(queue, folder / f"r{i:02d}.tsv")) for i in range(WORKERS)]
    for worker in workers:
        worker.start()
    rest = b""
    # gzip as a program of its own: reading and parsing then go on side by side.
    with subprocess.Popen(["gzip", "-dc", *([] if source == "-" else [source])], stdout=subprocess.PIPE, bufsize=1 << 22) as unpacked:
        while data := unpacked.stdout.read(8 << 20):
            data = rest + data
            cut = data.rfind(END) + len(END)
            if cut < len(END):
                rest = data
                continue
            queue.put(data[:cut])
            rest = data[cut:]
    for _ in workers:
        queue.put(None)
    for worker in workers:
        worker.join()
    if unpacked.returncode or any(worker.exitcode for worker in workers):
        sys.exit("The file was not read to its end.")


if __name__ == "__main__":
    main()
