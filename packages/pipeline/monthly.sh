#!/usr/bin/env bash
# The catalogue of one month, from the monthly release file of Discogs (CC0) to the files that
# the server takes (.github/workflows/catalogue.yml runs it; about 15 GB of disk at its peak).
#
#   packages/pipeline/monthly.sh newest           the newest month that Discogs has finished, YYYYMM
#   packages/pipeline/monthly.sh build YYYYMM DIR
#
# DIR/out then holds: world-archive.db.zst.00, .01 ... (every pressing, for /api/v1),
# time.tar.zst (the page of the years) and catalogue.json, which names them with their sha256.
set -euo pipefail
export LC_ALL=C.UTF-8 # the builds read and write names in every alphabet
SITE=https://data.discogs.com
PART=1900M # GitHub takes files under 2 GB

get() { curl -fsSL --retry 5 --retry-delay 20 --connect-timeout 30 -A 'disco-world-catalogue/1.0' "$@"; }
address() { echo "$SITE/?download=data%2F${1:0:4}%2Fdiscogs_${1}01_$2"; }

newest() {
  local year names month
  for year in "$(date -u +%Y)" "$(($(date -u +%Y) - 1))"; do
    names=$(get "$SITE/?prefix=data/$year/" | grep -oE 'discogs_[0-9]{8}_(CHECKSUM\.txt|releases\.xml\.gz)' | sort -u || true)
    # The list of fingerprints is the last file to come: with it, the month is complete.
    while read -r month; do
      if grep -q "discogs_${month}01_releases" <<<"$names"; then echo "$month"; return; fi
    done < <(grep -oE '[0-9]{6}01_CHECKSUM' <<<"$names" | cut -c1-6 | sort -r)
  done
  echo "No finished month on $SITE" >&2
  return 1
}

build() {
  local month=$1 work=$2 wanted got
  [[ $month =~ ^20[0-9]{4}$ ]] || { echo "A month is YYYYMM" >&2; return 2; }
  mkdir -p "$work/rows" "$work/time" "$work/out"
  wanted=$(get "$(address "$month" CHECKSUM.txt)" | awk '/_releases\.xml\.gz$/ { print $1 }')
  [[ $wanted =~ ^[0-9a-f]{64}$ ]] || { echo "No fingerprint for $month" >&2; return 1; }

  # Read as it arrives: 11 GB that never touch the disk. The fingerprint is known at the end.
  mkfifo "$work/copy"
  sha256sum <"$work/copy" >"$work/got" &
  local sum=$!
  get "$(address "$month" releases.xml.gz)" | tee "$work/copy" | python3 -m packages.pipeline.time_extract - "$work/rows"
  wait "$sum"
  got=$(cut -d' ' -f1 "$work/got")
  [[ $got == "$wanted" ]] || { echo "The file is not the one that Discogs published: $got" >&2; return 1; }

  python3 -m packages.pipeline.time_map --rows "$work/rows" --output "$work/time" --processes 2
  python3 -m packages.pipeline.world_archive --rows "$work/rows" --output "$work/world-archive.db"
  rm -rf "$work/rows" "$work/world-archive.db.building"
  tar -C "$work" --sort=name --owner=0 --group=0 --mtime="${month:0:4}-${month:4:2}-01" -cf - time | zstd -q -10 -T0 -o "$work/out/time.tar.zst"
  zstd -q -6 -T0 -c "$work/world-archive.db" | split -b "$PART" -d - "$work/out/world-archive.db.zst."
  python3 - "$month" "$wanted" "$work" <<'PY'
import hashlib, json, sqlite3, sys
from pathlib import Path

month, source, work = sys.argv[1], sys.argv[2], Path(sys.argv[3])

def mark(path):
    with path.open("rb") as file:
        return {"bytes": path.stat().st_size, "sha256": hashlib.file_digest(file, "sha256").hexdigest()}

archive = work / "world-archive.db"
with sqlite3.connect(archive) as db:
    editions = db.execute("SELECT COUNT(*) FROM edition").fetchone()[0]
out = work / "out"
(out / "catalogue.json").write_text(json.dumps({
    "month": month, "source_sha256": source, "editions": editions,
    "works": json.loads((work / "time/years.json").read_text())["total"],
    "archive": mark(archive),
    "files": {path.name: mark(path) for path in sorted(out.iterdir())},
}, indent=1) + "\n")
PY
  cat "$work/out/catalogue.json"
}

case ${1:-} in
  newest) newest ;;
  build) build "${2:?month}" "${3:?folder}" ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
