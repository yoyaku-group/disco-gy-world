# Data licence

The data in this repository has several origins, and no single licence covers all of it. This file says, for each part, what you may do with it. The application code is under the [AGPL-3.0](LICENSE).

An earlier version of this file placed the genre names, descriptions, hierarchy and connections under CC0. That was a mistake: part of that material comes from Ishkur's Guide to Electronic Music, and we had no right to license it. Please do not rely on that version.

## Summary

| Data | Where | Origin | Licence |
|---|---|---|---|
| Genre map: genres, families, links, texts, record selections, walks, cities, routes, shop styles, positions, preview pictures | `packages/pipeline/world_map/tables/`, the files built from them, `packages/api/pages/previews/` | YOYAKU's own work, from the pages listed in `tables/SOURCES.md` | No licence chosen yet: ask before reusing |
| Record shops | `record_shops.json` | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Release counts per genre | `packages/pipeline/world_map/reference/release_counts.json` | [Discogs monthly data dumps](https://data.discogs.com/) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

`record_shops.json` lies in `packages/web/public/data/`.

## Conditions to know

- **ODbL (record shops).** Credit "© OpenStreetMap contributors", link to the licence, and share an adapted version of the database under the ODbL too.
- **CC0 (Discogs dumps).** CC0 does not cover trademarks or other people's rights. It applies to the monthly dumps, not to data or images from the Discogs API, which has its own [terms of use](https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use).
- **Video links.** A link gives no right over the video or the music.
- **Names of people.** Some data names artists and shop owners. Privacy law still applies when you reuse it.

## Pictures and fonts

| Item | Origin | Licence |
|---|---|---|
| Space Grotesk, JetBrains Mono | Their project authors | [SIL Open Font License 1.1](https://openfontlicense.org/) |
| Country borders | [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), through [world-atlas](https://github.com/topojson/world-atlas) | Public domain; ISC for the package |
| Earth image | NASA, Visible Earth, Blue Marble | NASA [media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/); credit NASA |

## Contributing data

Send only data you wrote yourself or found under a licence that allows reuse, and name the source. Do not copy text, lists or track selections from another guide. By contributing, you release your contribution under CC0 1.0.
