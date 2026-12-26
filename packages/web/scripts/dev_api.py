"""The API for development and browser tests: python scripts/dev_api.py PORT.

Without MAP_DIR: the map of the site. With MAP_DIR set (the browser tests: the map
builder's example), the plain pages show that map, and the styles of the pretend
shop's records lead to its genres (pretend-styles.json).
scripts/stack.js starts it, and names in STACK_DIR a folder that is emptied here.
"""

import json
import os
import shutil
import sys
from pathlib import Path

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

# What the last run left: the copy of the pretend catalogue, counters, pictures.
stack_dir = Path(os.environ["STACK_DIR"])
shutil.rmtree(stack_dir, ignore_errors=True)
stack_dir.mkdir(parents=True)

from packages.api import main  # noqa: E402

folder = os.environ.get("MAP_DIR")
if folder:
    from packages.api.map_data import read_map
    from packages.api.pages import make_images, routes
    from packages.api.shop import records
    from packages.api.shop.styles import StyleMap

    world = read_map(Path(folder))
    routes.init_pages(world)
    # The pictures of shared genres are drawn ahead for the real map only.
    previews = stack_dir / "previews"
    previews.mkdir()
    drawing = make_images.Drawing(world)
    for slug, genre in drawing.genres.items():
        drawing.draw(genre.name, "On the map of electronic music", slug).save(previews / routes.preview_file(slug))
    routes.PREVIEWS = previews
    styles = Path(__file__).with_name("pretend-styles.json")
    records.genres_of = StyleMap(json.loads(styles.read_text())["styles"]).genres_of

uvicorn.run(main.app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
