"""Preserve former World editions missing from a monthly snapshot in a new file."""
import argparse
import json
import re
import shutil
import sqlite3
from pathlib import Path

from .time_map import styles


def merge(source, target, legacy):
    if target.exists():
        raise FileExistsError(target)
    with source.open('rb') as original, target.open('xb') as copy:
        shutil.copyfileobj(original, copy, length=1024**2)
    db = sqlite3.connect(target)
    places = styles()
    try:
        with db:
            db.execute("ALTER TABLE edition ADD COLUMN legacy INTEGER NOT NULL DEFAULT 0")
            for row in legacy:
                rid = row['discogs_id']
                if db.execute("SELECT id FROM edition WHERE id=?", (rid,)).fetchone():
                    continue
                names = json.loads(row['styles'] or '[]')
                year = int(row['year'] or 0)
                title, artist, label, catno = (row[k] or '' for k in ('title','artist','label','catno'))
                video = re.search(r'(?:[?&]v=|youtu.be/)([a-zA-Z0-9_-]{11})', row['youtube_url'] or '')
                clips = video[1] + '~0~' + title if video else ''
                tags = '|'.join(names)
                db.execute("INSERT INTO edition VALUES(?,NULL,?,?,?,?,?,?,?,?,?,1)",
                           (rid, year, row['country'] or '', tags, row['format'] or '', artist, title, label, catno, clips))
                db.execute("INSERT INTO words(rowid,title,artist,label,catno,styles) VALUES(?,?,?,?,?,?)",
                           (rid, title, artist, label, catno, tags))
                genres = {g for name in names for g in places.get(name.lower(), ())}
                db.executemany("INSERT INTO filing VALUES(?,?,?,?)", [(g,year,rid,int(bool(video))) for g in genres])
                db.executemany("INSERT INTO volume VALUES(?,?,1) ON CONFLICT(genre,year) DO UPDATE SET n=n+1",
                               [(g, year) for g in genres | {''}])
        if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("Snapshot damaged")
        print(db.execute("SELECT COUNT(*) FROM edition").fetchone())
    finally:
        db.close()


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('source', type=Path)
    cli.add_argument('target', type=Path)
    cli.add_argument('legacy', type=Path, help='Former releases table as one JSON object per line')
    args = cli.parse_args()
    with args.legacy.open() as rows:
        merge(args.source, args.target, map(json.loads, rows))
