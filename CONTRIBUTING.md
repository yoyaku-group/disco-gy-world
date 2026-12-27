# Contributing to DiscoWorld

DiscoWorld is YOYAKU's map of electronic music, at [world.yoyaku.io](https://world.yoyaku.io). You can help with the map or with the code.

---

## The map

The map is the CSV tables of `packages/pipeline/world_map/tables/`:

| File | One line is |
|------|-------------|
| `families.csv` | a family of genres |
| `genres.csv` | a genre: name, year, family, text |
| `links.csv` | one genre leading to another, and why |
| `records.csv` | a record to listen to in a genre |
| `walks.csv` | a stop of a walk |
| `cities.csv` | a city and its genres |
| `city_links.csv` | a route between two cities |
| `shop_styles.csv` | a style of the shop and its genres |
| `moved.csv` | a former genre address and its new one |

The columns and their rules are in [the builder's README](packages/pipeline/world_map/README.md).

### Propose a correction

Open a [genre correction](https://github.com/yoyaku-group/disco-gy-world/issues/new?template=genre-correction.md) that says what to change and links a page that shows it. Or send a pull request:

1. Change the table. Add the address of the page you used to the `evidence` column, and its site to `SOURCES.md` if it is not there. Write texts in your own words.
2. Check, then build, from the repository root:

```bash
python -m packages.pipeline.world_map check --input packages/pipeline/world_map/tables
python -m packages.pipeline.world_map build --input packages/pipeline/world_map/tables --output packages/web/public/data
```

3. If a genre was added, renamed or removed, give a removed address its successor in `moved.csv`, and make the preview pictures again: `python -m pip install Pillow && python -m packages.api.pages.make_images`.
4. Commit the tables and the built files together.

Contributed data is released under CC0 1.0: see [DATA-LICENSE.md](DATA-LICENSE.md).

---

## Getting Started

### Prerequisites

- Node.js 22
- Python 3.11+
- Git

### Development Setup

```bash
# Clone the repo
git clone https://github.com/yoyaku-group/disco-gy-world.git
cd disco-gy-world

# A Python environment for the API
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r packages/api/requirements.txt 'pillow>=12,<14'

# The site with a pretend shop: the address is printed
cd packages/web
npm ci
npm run dev:all

# Or the API and the site apart, with your own map files in packages/web/public/data
python -m uvicorn packages.api.main:app --reload --port 8787   # from the repository root
npm run dev                                                     # in packages/web → http://localhost:5173

# Data pipeline (optional — only if you need to rebuild the DB)
cd packages/pipeline
pip install -r requirements.txt
python build_db.py
```

After a change of `packages/api/requirements.txt`, run the command written on the second line of `packages/api/requirements.lock` and commit both files. The API image and CI install the lock with its hashes, so every package named there needs its version and hashes.

### Running Tests

CI runs these four layers on every pull request. From the repository root, in a
Python 3.11 virtual environment (the two requirements files can share one):

```bash
# API
python -m pip install -r packages/api/requirements-dev.txt
python -m pytest packages/api/tests

# Pipeline
python -m pip install -r packages/pipeline/requirements-dev.txt
python -m pytest packages/pipeline/tests

# Web: lint, the sentences, unit tests, build
cd packages/web
npm ci
npm run lint
python3 scripts/check_purchase.py   # a new visible sentence: in French too, or listed as English only
npm test
npm run build

# End to end, in packages/web, on the build made above. It starts a pretend shop,
# the API and the site itself (ports 8788, 8787 and 4173): keep the Python
# environment active.
# The tests read an example map; its pictures are drawn with Pillow:
python -m pip install 'pillow>=12,<14'
npx playwright install chromium
npx playwright test --project=chromium          # computer
npx playwright test --project=iphone-chromium   # iPhone size and touch
```

For the phone, CI runs the `iphone` project instead: the same tests in WebKit,
Safari's engine (`npx playwright install webkit`). Set `E2E_WEB_PORT`,
`E2E_API_PORT`, `E2E_SHOP_PORT` or `E2E_PYTHON` if a port is taken or if
`python3` is not the right interpreter.

### Code Architecture

```
packages/
├── api/          FastAPI Python backend
│   ├── main.py           App entry + inline endpoints (/genres, /search, /stats)
│   ├── db.py             SQLite connection helper (discoworld.db)
│   ├── settings.py       Settings read from the environment (see .env.example)
│   ├── user_db.py        User SQLite (discoworld_users.db)
│   ├── sessions.py       Sign-in sessions, accounts, checks the routes ask for
│   ├── limits.py         Limits per visitor and work at the same time
│   ├── discogs_client.py Discogs API client, shares of its call allowance
│   ├── routes/           API routers
│   │   ├── releases.py       Release search
│   │   ├── recommendations.py Content-based neighbors
│   │   ├── search.py         Fuzzy unified search (genres, artists, labels)
│   │   ├── auth.py           Sign-in with Discogs (OAuth 1.0a), sign-out
│   │   └── ...               artists, cities, labels, shops
│   ├── shop/             The shop's records: prices, states, excerpts
│   └── pages/            Plain pages (genres, records, legal), English and French
├── web/          React app: the map, the places, the player, the basket
│   ├── src/
│   │   ├── App.jsx           The frame and the three views
│   │   ├── shell/            Screens, navigation, search, menu
│   │   ├── components/       The 3D views (hills, Earth, planet) and their parts
│   │   ├── player/           Excerpts, YouTube consent, kept records
│   │   ├── shop/             Prices, states and the basket
│   │   ├── panels/           Walks, "Where next?", record shops
│   │   ├── stores/           Zustand stores
│   │   ├── lib/              Map drawing, data loading, words in French
│   │   └── __tests__/        Unit tests
│   └── e2e/              Playwright browser tests
└── pipeline/     Python
    ├── world_map/            tables and builder of the map
    └── build_db.py           database of releases (optional)
```

---

## Submitting Changes

### Code Contributions

1. Fork the repo and create a branch from `main`
2. Make your changes
3. Run linting and tests
4. Open a Pull Request with a clear description of what changed and why

### Data Contributions

See [The map](#the-map).

---

## Code Style

### JavaScript / React
- ESLint config is in `packages/web/eslint.config.js` — run `npm run lint`
- Functional components with hooks
- Zustand for state management
- Descriptive variable names, no abbreviations

### Python
- Format with [black](https://github.com/psf/black): `black .`
- Type hints on all function signatures
- Docstrings on public functions

---

## Genre Dispute Resolution

Genre boundaries are open to discussion. When there is disagreement:

1. **Cite sources:** Wikipedia, MusicBrainz, Wikidata, Discogs styles, label and press pages.
2. **Discuss in the Issue.** Keep it respectful.
3. **Maintainers decide** when there is no consensus, and write their reason in the Issue.

The goal is accuracy and usefulness, not gatekeeping.

---

## Code of Conduct

This project follows the [Contributor Covenant Code of Conduct](https://www.contributor-covenant.org/version/2/1/code_of_conduct/). By participating, you agree to uphold a welcoming, inclusive environment.

**In short:** be respectful, be constructive, assume good intent.

---

## Questions?

Open a [Discussion](https://github.com/yoyaku-group/disco-gy-world/discussions) or file an Issue. We're happy to help you get started.
