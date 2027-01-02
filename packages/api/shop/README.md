# packages/api/shop: what is on sale at yoyaku.io

Read only. This package is the only part of DiscoWorld that calls the shop. It never touches a cart:
buying happens on yoyaku.io, at the `handoff` address that `/api/shop/live` returns.

## Routes

| Route | Answer |
|---|---|
| `GET /api/shop/status[?now=1]` | purchase mode, size and age of the catalogue. `now=1`: first asks the shop where its switch stands, once per `SHOP_LIVE_MEMORY` whatever the number of pages |
| `GET /api/shop/genres` | number of records in stock per genre of the map |
| `GET /api/shop/in-stock` | records by genre and text, sorted, a page at a time |
| `GET /api/shop/record/{sku}` | one record |
| `GET /api/shop/live?ids=1,2` | state and price right now, asked to the shop |
| `GET /api/shop/vinyl/{sku}` | silent pressing metadata, side labels and physical positions for an in-stock record, and what the shop says it looks like: a flat photo, a cut picture or the paper sleeve of a bare record. Asked again after 30 minutes; the old answer stands in when the shop fails or is busy |
| `GET /api/shop/tracks/{sku}` | audio excerpts |
| `GET /api/shop/clip/{index}/{sku}` | leads (302) to an excerpt that a supplier keeps, see below |
| `GET /api/search?q=` | genres, and `records` in stock |

Shapes: `models.py`, published in `/api/openapi.json`. A shop that does not answer gives HTTP 503
`{"error": "shop_unreachable"}`. More questions than the site may put to the shop give 429 with `Retry-After`: the
shop is well, and the web app asks again by itself (`packages/web/src/lib/patientFetch.js`).

## How it works

- **One pace** (`Pace` in `upstream.py`). A shop takes a few questions a second from one address and refuses the others,
  whatever they are about. So every question leaves through one door: four at once after a quiet moment, then 4 a
  second. When several wait, the live check leaves first, then the catalogue, then the excerpts of visitors, last those
  that the site asks by itself: a crowd that listens never holds back somebody who buys. A 429 of the shop stops them all
  for a moment; then a live check leaves again by itself, and the page asks again for an excerpt.
- **Catalogue** (`catalogue.py`). Read every 10 minutes, one page at a time, into a new object that replaces the old
  one only if the reading is complete and holds at least 60 % of the previous number of records. A reading that lacks
  records is done once more, and what is still missing is logged. After a failure it tries again after 1, 2, 4... minutes,
  10 at most. Each good reading is written to one JSON file, so a restart starts with the last good list. A page is as old
  as the date the shop wrote in it (`generated_at`). After 60 minutes without a good reading the catalogue is `stale`:
  records stay listed, `price` is null and `buy` becomes `unavailable`.
- **Only records**. The shop lists its T-shirts, slipmats, gift cards and supplies with the records. Left out everywhere:
  a product that has neither a music style nor an excerpt, one that has no artist, no label and no excerpt, and the few
  references of `NOT_RECORDS` in `records.py` (sold like a record, and not one). So `count` is a little lower than the
  shop's own total.
- **Live check** (`live.py`). Ids asked by different visitors travel together, up to 50 per call; the same id is
  asked once per 10 seconds; at most 4 calls per second and 2 at a time; 4 seconds per visitor; pause of 30 seconds after
  5 failures in a row. Ids that the shop refuses for its pace leave again for 4 seconds, and that is one failure, not one
  for each time. Ids that are not in the catalogue may use only a fifth of the queue, and one visitor 40 of its
  500 places. Every other route shows what it learned (sold, new price) until a reading of the catalogue that started
  later. It is written to the file at once, so a restart does not forget it.
- **Excerpts** (`tracks.py`). Only for records of the catalogue: the shop is never asked about another reference. A
  reference may hold spaces or a slash (`9%2FX`). Remembered one day, "no excerpt" three hours, for as many records as a
  catalogue can hold, in a file beside the one of the catalogue: a record costs the shop one call a day, and a restart
  none. While the site asks again by itself (next point), an answer that has had its day is still given, for a second
  day at most. At most 20 per record, https, on the listed hosts only.
  2 calls at a time for visitors, and one of the site itself; a question waits 4 seconds at most for a turn, then the
  shop has 4 seconds. One visitor has 2 questions under way at most: the next ones wait behind these, not in front of
  other visitors. Answer or refusal within 8 seconds in all.
- **Excerpts that a supplier keeps**. Some records have theirs on the supplier's own server. The shop plays them through
  its sound server, with a pass of an hour that comes with the list. For the suppliers named in `SHOP_AUDIO_SUPPLIERS`,
  the list gives an address of this site, which leads to the sound server with the pass of the moment. A pass stays in
  memory only, and is asked again ten minutes before its end. Only passes for an excerpt are used, never one that opens
  the whole track. A browser follows only if the web server's rule on what a page may load names the sound server
  (`media-src`).
- **What can be heard** (`ahead.py`). The shop says `has_audio` of a record that has a list of tracks, even when their
  files are on another host, or when its route refuses the reference. So a record whose answer held nothing to play is
  shown with `has_audio: false`, until another answer brings an excerpt; the file of the catalogue remembers it. A 404
  about a reference that the route takes is a route that is away: it says nothing about the record.
  After each reading the site asks by itself about the first records on sale of each genre, until 3 of them can be
  heard, about the 20 newest ones, then about all the others: one question at a time, a second apart, only while no
  visitor asks anything, and none during a pause or in mode `off`. For 1,950 records that is half an hour after the very
  first start, then about two questions a minute: so let that half hour pass before you announce a new install. Their
  failures are not counted by the pause of the visitors: after 5 in a row the site waits for the next reading, and a
  record that failed is left alone for three hours.
- **One visitor** is one address (a /64 for IPv6), read from the `X-Real-IP` header that the proxy on the same machine
  sets. With a proxy elsewhere (another container), give its address to uvicorn in `FORWARDED_ALLOW_IPS`; without that,
  all visitors share the limits of one.
- **The door** (`upstream.py`). No redirect, no cookie, 1 MB per answer (5 MB per catalogue page) once decompressed.
- **Mode**. `off`, `preview` or `on`: the most restrictive of the shop's own word (heard in each catalogue page and each live
  answer, forgotten after 60 minutes of silence) and world's own switch (read at each request). Anything unknown is `off`.
  A page left open asks for the status every 40 seconds with `now=1`, and so follows both switches within a minute: 40
  seconds, 10 during which the shop is not asked again, and 4 at most for its answer.
- **Genres** (`style_map.json`, `styles.py`). Each music style of the shop gives 0 to 3 genres of the map: see below.
- **Search** (`text.py`). Accents, case, punctuation, "&"/"and" and "The" are ignored; `ABC-01`, `abc 01` and `ABC01` are the same.
  Of a long text, the first 10 different words are compared. The records are read twice at most for one text.
  In `/api/search`, a catalogue number written as typed comes first: `FS007` and `FS-007` are two records.
  When nothing answers there, titles close to the text are given ("mahagony" gives "Mahogany"): one mistake in a word
  of 4 to 6 letters, two in a longer one, none in a short word or a number.
- Everything runs in the event loop with time limits, so a slow shop never holds the other routes. The API must stay on
  one uvicorn process: with several, each one would read the shop for itself.

## Genres of a record

`style_map.json` has one line per music style of the shop:

| Field | Meaning |
|---|---|
| `slug`, `name`, `records` | as in the shop's public list (`/wp-json/wp/v2/musicstyle`; `records` is its `count`) |
| `genres` | genre slugs of the map, 3 at most |
| `use` | `exact`, `wide` (counts only when no `exact` style is there) or `none` (no genre) |

A record keeps 3 genres at most. The style with the fewest records in the shop speaks first, because it says more than a
common one; with the same number, the longer name, which is the narrower kind. The order in which the shop sends the
styles and the order of the file play no part.

Two styles are read with the others of the record beside them, on the map itself (`neighbours` in `styles.py`: the same
genre, the same region, or a line between the two):

- A style that names several genres (Hardcore: Breakbeat Hardcore and Hardcore) means those that have a neighbour among
  the other genres of the record. Alone, it means them all; beside other music only, none.
- A record with styles for more than 5 genres has some that hardly belong to it, and the rarest are the least sure. There
  a style also counts for the number of other genres of the record that are its neighbours.

The genres of a style are given together, or not at all when there is no room left: nobody said which one a record is.
So give a style several genres only when its name covers them all.

Pop, Folk, Vocal and the like say nothing about a hill: these styles are `none`. A record without any genre is
`unplaced` and stays in the general list. So does a record whose styles are new in the shop: add a line here.
When the map changes, only `genres` and `use` change.

## Settings

An install where none of `SHOP_MODE`, `SHOP_MODE_FILE`, `SHOP_BASE_URL` is set never calls the shop: mode `off`, empty
catalogue. To list the records without selling, set `SHOP_MODE=off`.

| Variable | Default | Meaning |
|---|---|---|
| `SHOP_MODE` | unset = `off` | world's own switch: `off`, `preview`, `on` |
| `SHOP_MODE_FILE` | unset | file that holds the same word; changing it needs no restart. With both, the most restrictive wins |
| `SHOP_BASE_URL` | `https://yoyaku.io` | https only, or http on this machine for tests |
| `SHOP_SNAPSHOT` | `data/processed/shop_catalogue.json` | the last good catalogue; the folder must be writable and survive a redeploy |
| `SHOP_READ_EVERY` | 600 | seconds between two readings |
| `SHOP_PAGE_TIMEOUT` | 20 | seconds for one catalogue page |
| `SHOP_CALLS_PER_SECOND` | 4 | questions a second to the shop, all kinds together, behind the four that may leave at once; keep it above two live calls |
| `SHOP_STALE_AFTER` | 3600 | seconds before the catalogue counts as old |
| `SHOP_MIN_RATIO` | 0.6 | smallest share of the previous catalogue that is believed |
| `SHOP_LIVE_MEMORY` | 10 | seconds during which an id is not asked again |
| `SHOP_LIVE_TIMEOUT` | 4 | seconds |
| `SHOP_LIVE_GAP` | 0.5 | seconds between two live calls |
| `SHOP_BREAKER_FAILURES` / `SHOP_BREAKER_PAUSE` | 5 / 30 | failures in a row, then seconds without any call |
| `SHOP_TRACKS_MEMORY` | 86400 | seconds during which the excerpts of a record are not asked again |
| `SHOP_SILENCE_MEMORY` | 10800 | the same for a record without an excerpt: the shop may add one. Forgotten at a start with other audio servers |
| `SHOP_TRACKS_AHEAD` | 3 | records to hear per genre before the site asks about all the others; 0 = it asks nothing by itself, and writes what it knows only when it stops |
| `SHOP_TRACKS_PER_MINUTE` | 600 | most calls per minute to the audio route; keep it several times the next one |
| `SHOP_TRACKS_PER_VISITOR` | 120 | the same, for one visitor |
| `SHOP_AUDIO_HOSTS` | yoyaku.io and its CDN | hosts, separated by commas |
| `SHOP_AUDIO_SUPPLIERS` | none | suppliers whose excerpts the shop's sound server takes: hosts, separated by commas |
| `SHOP_AUDIO_RELAY` | `label.yoyaku.fr` | that sound server |

If the shop really loses more than 40 % of its records at once, the new list is refused and the site goes stale after an
hour. Check the shop, then restart once with `SHOP_MIN_RATIO=0`, or delete the snapshot file and restart.

## Tests

`python -m pytest packages/api/tests -k shop`. `packages/api/tests/fake_shop.py` plays the shop with invented records:

    python -m packages.api.tests.fake_shop --port 4601

It prints the settings to start the API next to it. `POST /__control` changes a price, sells a record, slows down, fails.
