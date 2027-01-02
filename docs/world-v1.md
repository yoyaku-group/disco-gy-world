# Disco World clients

The base is https://disco.gy/api/v1. Read-only JSON, no credentials. Keep the existing storefront for checkout, account and shop previews. Do not send shop cookies to World.

* GET /map returns the small map, including genres, coordinates and families. It works independently of the archive.
* GET /timeline?genre=disco&year_min=1970&year_max=1989 returns years for the selected genre, genre counts within the bounds and additional genre names. Zero means undated. Counts represent pressings. A pressing can be filed in several genres.
* GET /releases or /search accepts genre, q, master, year_min, year_max, mode (all, listen or available), limit (1–100) and cursor. Pass next unchanged as cursor until null. Discard cursors when filters change. Browse by descending year then ID. Text searches use descending ID to keep broad terms fast.
* GET /facets?genre=house&year=1988 tells what the pressings of a genre in one year can be narrowed to: `counts` holds [country, format, pressings, pressings with a video], the largest first, and `available` how many the shop sells. Formats are vinyl, shellac, cd, cassette, file and other. With a catalogue built before January 2027 `counts` is empty.
* GET /releases also accepts country (as in `counts`), format and sort=wanted, together with a genre and one single year (year_min = year_max). sort=wanted puts the most wanted record first and lists each record once, with a pressing that has a video when there is one. They answer 503 while the catalogue does not know countries and formats.
* GET /releases with q and sort=best puts the record that the words ask for first (its reference, its title, its artist, then its label), the best known one before the others, and each record once before its other pressings. Without sort, a text search still goes by descending edition number.
* In the lists, a pressing without a video comes with those of another pressing of the same record (same Discogs master). `mode=listen` still keeps only the pressings with a video of their own, and the detail of a pressing never borrows one.
* GET /pictures/VIDEO.webp is the square picture of a record, made from the still of that video: a label lies on a black record, a sleeve fills the square. `?or=VIDEO,VIDEO,VIDEO` names up to three other videos of the record: the first still with the shape of a label or of a sleeve is taken. 404 when there is no still.
* GET /releases/1 returns [one edition](world-v1-example.json), including first_year and pressings for its master. GET /recommendations?release_id=1 returns related editions.
* When the archive has no videos for a non-legacy edition, its detail response can include clips confirmed on that pressing in `/viewer`. Suggestions stay in the viewer for manual selection. Use `tracklist[].video_id` to associate tracks with clips. List order carries no track information. Search and shop audio availability are unchanged.
* A null shop means no unique match. Only use shop.sku and shop.id from an exact match. Recheck availability in the storefront. Videos are references: load one only when the visitor presses Play. A 503 may mean the archive is being replaced or that a search is too broad. Keep the map available.

Share /?tab=browse&genre=disco&from=1970&to=1989 or /?tab=browse&release=1 and /?tab=radio. The native scheme uses yoyaku://world with the same query. Existing genre and record links are unchanged.

Build offline from the monthly time_extract shards with
`python -m packages.pipeline.world_archive --rows DIR --output data/world-archive.db`.
Use a fresh destination. Verify the count and sample API responses before replacing the read-only snapshot. Do not commit the database or serve it as a static file.

To retain historical records export the previous releases as JSON lines, including discogs_id, artist, title, label, catno, country, year, format, styles (JSON array string) and youtube_url. Run
`python -m packages.pipeline.world_reconcile monthly.db merged.db legacy.jsonl`.
Only missing IDs are added and flagged legacy. Their metadata remains available without a shop link.

A machine of ours does this once a month (`packages/pipeline/monthly.sh all DIR`; Discogs refuses its files to GitHub
Actions): `build` reads the
release file of Discogs as it arrives, compares its fingerprint with the published one, and leaves the archive and the
files of the page of the years as the release `catalogue-YYYYMM` of this repository. The server takes the newest one.
