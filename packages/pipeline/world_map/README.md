# The map of the site

Turns our own CSV files into the data of world.yoyaku.io. Standard library only, Python 3.11 or later, run from the root of the repository:

    python -m packages.pipeline.world_map check --input FOLDER
    python -m packages.pipeline.world_map build --input FOLDER --output packages/web/public/data
    python -m packages.pipeline.world_map check --input FOLDER --output packages/web/public/data

1. Says what is wrong with the CSV files. Writes nothing, takes a second.
2. Writes the files below. For 130 genres, 20 to 70 seconds the first time, then about 10. The same CSV files and the same `reference/places.json` always give the same bytes.
3. For CI: proves that the files of the site are what the CSV files give, and that no file of the earlier map is left. Needs no database.

Never edit the files it writes: correct the CSV files and build again.

| Written | For | Weight, 128 to 140 genres |
|---|---|---|
| `map.json` | the first screen, all three 3D views, the pages | 34 to 37 KB, 7 compressed (25 at most, or the build is refused) |
| `genres.json` | an opened genre, the walks. Loaded after the first screen | 215 to 233 KB, 67 to 73 compressed |
| `cities.json` | the Earth view: cities and routes | 18 KB, 6 compressed |
| `packages/api/shop/style_map.json` | the genres of the shop's records | |
| `reference/places.json`, here | the next build: where visitors know each genre. Commit it with the others | 7 KB |

Weights come from two trial maps of full size. With another output folder, `style_map.json` is written next to the other files and `places.json` is read but not written: a trial shows what the site would become, and touches neither the shop nor the site.

| Option | |
|---|---|
| `--database FILE` | count the releases again in this database. Default: `data/discoworld.db` when it is there |
| `--picture FILE` | also draw the map, to look at it: `.svg`, or `.png` when Chromium is installed |
| `--strict` | refuse remarks too |
| `--new-places` | draw the whole map again. **Everything moves**: see "Changing the map" |
| `--date`, `--style-map` | another day than today, another place for the shop's file |

## Changing the map once it is online

A build of the site writes the place of each genre in `reference/places.json`, and the next one keeps them.

| Change in the CSV files | What moves |
|---|---|
| a text, a year, a link, a style, a record | nothing |
| a new genre | it goes beside its family, near its linked genres. The hills around it make room, never by more than 4.3 units in 40 trial changes made one after the other |
| a genre removed | nothing, or the part of its family that it held together |
| a genre in another family | that genre, and a little the hills around it |
| a new family, families in another order | the build may be refused: only a new map can obey the rules |

The build says how many genres are new and how far the others moved, and names those that moved more than 6 units, the distance between two hills. A build with `--new-places` forgets the places and draws the best map again: use it until the site is open to visitors, and hardly ever after. Without `places.json`, that is what every build does.

## What it refuses

All errors are said at once, with the file and the line, and nothing is written. A file that is missing or cannot be read hides nothing: only the rules that need it are left out. Refused: unknown slug, anything there twice, a loop in time, a genre without two links or without a record, a missing text, a text or a name too long, HTML or an invisible character, a record twice, a city without a genre, an old address without a destination, a shop style without a line, a value that the site cannot use.

A **remark** does not stop the build: a number that differs from the plan of the map (110 to 140 genres, 4 to 6 records for each...), a missing source, two genres that claim the same Discogs style. Three remarks need the drawn map or the releases, so only `build` and `check --output` say them: two families that touch and have nearly the same colour, two family names that cover each other on a phone, a Discogs style that no release carries.

`reference/` holds what the CSV files answer to:

- `old_slugs.csv`: the addresses the site had before;
- `shop_styles.csv`: the music styles of the shop and their number of records, from its public list. When the shop adds a style, add it here and in the CSV file;
- `release_counts.json`: written by a build that has the database, used by the ones that have not. Commit it. When the Discogs styles of a genre change, build once with the database.

## How it decides

**Places** (`layout.py` for a whole map, `places.py` to keep it). Families first, each one next to the family before it and the one after it in `families.csv`. Then the genres on a honeycomb, near the genres they are linked with. Then the honeycomb loosens: large hills take more room, valleys open between families. The build is refused if two hills are closer than 6 units, if a family is in two pieces, or if two families that follow each other do not touch. A map of 130 genres is about 75 units wide and 100 high: seen whole on a phone 390 pixels wide, the closest hills are about 28 pixels apart.

**Names of the families** (`x`, `z` of a family). Between two or three of its hills, near the middle of its ground, and chosen together so that no name covers another at 14 px on a screen of 390 x 664 with the whole map in view. A long name at the edge may still pass the side of the screen by a few pixels: the site must push it back inside.

**Releases and size.** `releases` is the number of releases in the Discogs monthly data (CC0) that carry a style meaning this genre. Styles marked `~` are wider and do not count. A genre that has only those gets `0`, which means "not counted": show no number. `size` is the rank by releases: 5 for the first tenth, then 4, 3, 2, 1. Without a number, the links decide.

**"Where next?"** (`next`). Always three. Links first, because they have a reason: one onward, one back, then the best that is left. Among links of one kind, the largest hill wins. What lacks is the nearest hill without a link, `near`. `after` and `before` always have a `reason`, `near` never has one.

A reason speaks of the newer genre: "Slower, warmer, more jazz". Next to an `after` it can stand alone. Next to a `before` it would say something false about the older genre, so show its direction: "Led to Deep House: slower, warmer, more jazz".

**Order.** Families, walks and records keep the order of the CSV files. The home screen starts with the first walk: put the best one first. `map.json` holds its stops under `start`, so that the button of the first screen does not wait for `genres.json`.

**Routes.** A link between two genres that were born in two cities of `cities.csv` is a route. Between the same two cities, only the first in time is kept. A birthplace that is a country, two cities, or a city that `cities.csv` does not have gives no route: `build` and `check` print them, with the number of routes.

## The 3D views

Of the map, they need `map.json` and `cities.json`, nothing else.

| Goes away | KB | Instead |
|---|---|---|
| `world.json` | 298 | `map.json`, then `genres.json` |
| `release_particles.json` | 10,301 | nothing: the daylight look has no particles |
| `genre_planet.json` | 49 | computed from `map.json`, below |
| `genre_heightmap_meta.json` | 2 | nothing: no code of the site reads it. `genre_heightmap.png` is only there where its program was run |
| `arcs.json` | 7 | `routes` in `cities.json` |
| `curated_paths.json` | 8 | `walks` in `genres.json` |

The program neither opens nor deletes them. It names those that are left. The other files of that folder are not part of the map.

**Planet.** Turn the map a quarter and wrap it with equal areas: `lng = 165° * z / max|z|`, `lat = asin(sin 68° * x / max|x|)`. The land of a genre is what is nearest to its hill, up to `2.4 / sqrt(number of genres)` radians. The rest is sea. Tried on maps of 44, 128 and 140 genres: every family is one land, a fifth to a quarter is sea, no genre has less than half of the average land.

## From version 1 to version 2

| Version 1 | Version 2 |
|---|---|
| `world.json` `meta.version`, a text | `map.json` `meta.version`, the number 2 |
| `genres[].slug`, `name`, `year`, `x`, `z` | the same in `map.json`. An old slug leads to the new one through `moved` |
| `genres[].scene` | `family`: the id of an entry of `families` (`id`, `name`, `hue`, `text`, and `x`, `z` for its name). They are listed in the order to show them, there is no `order` field |
| `genres[].color` | `families[].hue`, 0 to 359 |
| `genres[].biome`, `biomes` | gone |
| `genres[].y` | gone: all hills stand on the same ground |
| `genres[].size` | `size`, 1 to 5 |
| `genres[].trackCount`, `release_count` | `releases`. 0 means "not counted" |
| `genres[].emerged` | `period` |
| `genres[].aka`, a text with commas | `genres.json` `genres[slug].also`, a list |
| `genres[].description` | `genres.json` `genres[slug].text` |
| | new in `genres.json`: `birthplace` (empty when not known) and `next` |
| `links[].source`, `target`, `startYear` | `links[].from`, `to`, `year`. No end year |
| `tracks[slug][]` | `genres.json` `genres[slug].records[]` |
| `artist`, `title`, `year` | the same. New: `label`, `discogsId`, `why` |
| `youtube`, an address or nothing | `video`, the 11 characters of the id, or `null` |
| `cities.json` `cities[].id`, `name`, `country`, `lat`, `lng`, `genres` | the same, with the new slugs |
| `description`, `scene_peak` | `text`, `period` |
| `release_count`, `top_labels`, `label_count`, `meta` | gone |
| `arcs.json` `genre_flows[].from`, `to`, `genre`, `decade` | `cities.json` `routes[].from`, `to`, `genre`, `year`, and `reason` |
| `arcs.json` `label_arcs` | gone |
| `curated_paths.json` `[].id`, `title`, `description`, `waypoints[].slug`, `note` | `genres.json` `walks[].id`, `title`, `text`, `stops[].genre`, `note` |

## Tests

    python -m pytest packages/pipeline/tests/test_world_map.py packages/pipeline/tests/test_world_map_check.py

They need pytest only. The example in `packages/pipeline/tests/fixtures/world_map` has 44 invented genres. Its `expected/` folder holds the four files as the site gets them: use it to try the API or the web app before the real map is there. After a change of the program that changes them on purpose, build them again:

    cd packages/pipeline/tests/fixtures/world_map
    PYTHONPATH=../../../../.. python -m packages.pipeline.world_map build --date 2026-12-25 --input input --reference reference --output expected
