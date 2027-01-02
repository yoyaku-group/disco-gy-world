<p align="center">
  <h1 align="center">DiscoWorld</h1>
  <p align="center"><strong>A map of electronic music. Tap a place. Hear it.</strong><br>
  Every hill is a genre. Where a sleeve stands on it, there is a record to hear, from the YOYAKU shop in Paris.</p>

[![DiscoWorld](https://world.yoyaku.io/social-preview.png)](https://world.yoyaku.io)

[![CI](https://github.com/yoyaku-group/disco-gy-world/actions/workflows/ci.yml/badge.svg)](https://github.com/yoyaku-group/disco-gy-world/actions)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Data: see DATA-LICENSE](https://img.shields.io/badge/data-see%20DATA--LICENSE-green.svg)](DATA-LICENSE.md)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg?logo=react)](https://react.dev)
[![Three.js](https://img.shields.io/badge/Three.js-r183-black.svg?logo=three.js)](https://threejs.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688.svg?logo=fastapi)](https://fastapi.tiangolo.com)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

---

## What is DiscoWorld?

DiscoWorld shows electronic music as a 3D map you can walk through. Genres are hills grouped in families, cities stand on a globe, and walks lead from one genre to the next, with the reason each step leads there. A tap on a place plays short excerpts of the records the YOYAKU shop has in stock. A basket collects them, and one tap takes it all to yoyaku.io, where you pay. Music the shop does not sell plays from YouTube, and nothing is loaded from there before you press Play.

### Three ways to explore

| View | What you see |
|------|-------------|
| **Genres** | A landscape where every genre is a hill. A sleeve on a hill means a record of that genre is in stock today. |
| **Cities** | The Earth, with the scenes behind the records and the threads between them. |
| **Planet** | The same genres, as lands on one planet. |

### What it does

- **Records you can buy**, with the price and state the shop has just confirmed: buy one at once, or keep up to 20 in a basket
- **Excerpts from the shop** in a player that stays while you walk on; the music that is not sold plays from YouTube when you press Play
- **Walks** through the history of the genres, and a "Where next?" that gives a reason for every suggestion
- **Search** by artist, record, label or genre
- **Record shops** near a city, from OpenStreetMap
- **Kept records** on your device, no account
- **Works offline**: the map and the basket stay, and it installs on a home screen
- **Without 3D** a flat map takes over; without JavaScript the plain pages (`/genres`, `/genre/...`, `/record/...`) still work
- The whole site is also in **French**, texts of the genres, records and cities included

## The map

The map is written by hand in [CSV tables](packages/pipeline/world_map/tables/): families, genres, links, records, walks, cities, routes and the correspondence with the shop's styles. [SOURCES.md](packages/pipeline/world_map/tables/SOURCES.md) says where the facts come from. A program builds the files that the site and the API read; they are never edited by hand.

**Rebuild it**, from the repository root (Python 3.11):

```bash
python -m packages.pipeline.world_map check --input packages/pipeline/world_map/tables
python -m packages.pipeline.world_map build --input packages/pipeline/world_map/tables --output packages/web/public/data
python -m pip install Pillow && python -m packages.api.pages.make_images   # the preview pictures
```

The number of records per genre and the places of the hills of a previous build are kept in `packages/pipeline/world_map/reference/`. All options: [the builder's README](packages/pipeline/world_map/README.md).

**Propose a correction:** open a [genre correction](https://github.com/yoyaku-group/disco-gy-world/issues/new?template=genre-correction.md), or a pull request that changes a table, with a page that shows the fact.

---

## Quick Start

With Node.js 22 and Python 3.11:

```bash
git clone https://github.com/yoyaku-group/disco-gy-world.git
cd disco-gy-world
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r packages/api/requirements.txt 'pillow>=12,<14'

cd packages/web
npm ci
npm run dev:all
# Open the address it prints: a pretend shop, the API and the site
```

No real shop is called and nothing can be bought. The settings are described in
`.env.example`.

### Run with Docker (one command)

For a zero-setup local environment, use Docker Compose instead of installing
Node and Python yourself:

```bash
cp .env.example .env          # optional Discogs keys; core 3D needs none
docker compose up --build
# Web → http://localhost:5173   API → http://localhost:8787/api/docs
```

This builds two containers:

| Service | Stack | Port | Notes |
|---------|-------|------|-------|
| `web`   | `vite build` → nginx | `5173` → 80 | Serves the SPA; proxies `/api` → the `api` service |
| `api`   | FastAPI / uvicorn | `8787` | Bundles the map files and the record shop list |

Mount a pipeline-built `data/discoworld.db` (via the `./data` volume) to enable
the full release search and recommendations; without it the release routes answer
from the records of the map.

> **Local development only.** This Compose setup is for running the app on your
> machine — it is **not** the production deployment path. Production is deployed
> with a separate tool, not Docker.

> **Note:** The map loads from the JSON files of `packages/web/public/data/`; the
> [map builder](packages/pipeline/world_map/README.md) writes them from CSV tables. No
> database is needed to explore it.

### Building the database (optional)

```bash
# Download the monthly dump of releases (about 7 GB) from https://data.discogs.com/
mkdir -p data/discogs-dump

# Build the database
cd packages/pipeline
pip install -r requirements.txt
python build_db.py
```

---

## Architecture

```
packages/
├── web/           React app: the map, the places, the player, the basket
│   ├── src/
│   │   ├── shell/         Screens, navigation, search, menu
│   │   ├── components/    The 3D views (hills, Earth, planet) and their parts
│   │   ├── player/        Excerpts, YouTube, kept records
│   │   ├── shop/          Prices, states and the basket
│   │   ├── panels/        Walks, "Where next?", record shops
│   │   ├── stores/        Zustand state
│   │   └── lib/           Map drawing, data loading, words in French
│   └── e2e/           Playwright browser tests
├── api/           FastAPI: the shop's records (shop/), plain pages (pages/),
│                  search and music data (routes/)
└── pipeline/      Python data processing; world_map/ builds the map of the site
```

```
CSV tables ──► world_map build ──► map.json, genres.json, cities.json ──► web app and API
                                   style_map.json                     ──► shop styles to genres
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | Vite + React 19 + Zustand, installable (PWA) |
| **3D** | three.js (hills, planet and Earth) |
| **Sound** | The shop's excerpts (HTML audio); YouTube when you press Play |
| **Backend** | FastAPI (Python 3.11+), SQLite |
| **Testing** | pytest + Vitest + Playwright |
| **CI** | GitHub Actions (web, API, pipeline and end-to-end jobs on every PR) |

---

## Testing

Four layers, all run by CI on every pull request: API and pipeline (pytest), web
unit tests (Vitest), and end-to-end tests in a real browser (Playwright). The
commands are in [CONTRIBUTING.md](CONTRIBUTING.md#running-tests).

---

## Contributing

We welcome contributions from everyone! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

**Five contributor roles:**

| Role | What you do |
|------|------------|
| **Genre Cartographers** | Refine genre boundaries, connections, and descriptions |
| **City Scouts** | Add cities and their musical scenes to Earth Mode |
| **Crate Curators** | Suggest tracks that define a genre neighborhood |
| **Data Enrichers** | Improve release metadata and genre classifications |
| **Visual Builders** | Build UI components, shaders, and 3D features |

---

## Data Sources

| Source | What | Licence |
|--------|------|---------|
| [MusicBrainz](https://musicbrainz.org/) | Genre names and relations; release data | CC0 |
| [Wikidata](https://www.wikidata.org/) | Genre names, dates and places | CC0 |
| [Wikipedia](https://www.wikipedia.org/) | Pages we checked facts against; no text copied | - |
| [Discogs data dumps](https://data.discogs.com/) | Styles, years, countries, records | CC0 |
| [OpenStreetMap](https://www.openstreetmap.org/) | Record shops | ODbL |

---

## License

- **Code:** [AGPL-3.0](LICENSE) — use it, modify it, but share your changes
- **Data:** several licences, see [DATA-LICENSE.md](DATA-LICENSE.md)

---

## Credits

- [Ishkur's Guide to Electronic Music](https://music.ishkur.com/) — the genre map that inspired this project
- [Discogs](https://www.discogs.com/), [MusicBrainz](https://musicbrainz.org/) and [Wikidata](https://www.wikidata.org/) — open data
- [Every Noise at Once](https://everynoise.com/) and [Radiooooo](https://radiooooo.com/)

---

Created by [Benjamin Belaga](https://github.com/benjaminbelaga), who runs [YOYAKU](https://yoyaku.io) records in Paris.
