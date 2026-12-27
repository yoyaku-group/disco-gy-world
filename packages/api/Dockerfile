FROM python:3.11-slim

WORKDIR /app

COPY packages/api/requirements.lock .
RUN pip install --no-cache-dir --require-hashes -r requirements.lock

# Package layout required for main.py's relative imports
# (`from .routes...`), so it must run as `packages.api.main:app`.
COPY packages/__init__.py packages/__init__.py
COPY packages/api packages/api

# Static datasets the API reads at import / runtime.
# The map (map.json, genres.json, cities.json) lives under the web package; copy the
# whole data dir so that the shop list is found too.
COPY packages/web/public/data packages/web/public/data

# The databases, when there are some (discoworld.db is built by the pipeline).
# The runtime ./data volume mount shadows this at compose up.
COPY data data

EXPOSE 8787

CMD ["uvicorn", "packages.api.main:app", "--host", "0.0.0.0", "--port", "8787"]
