"""Settings read from the environment, at the moment they are needed.

DISCOWORLD_ORIGIN   address of the site, for example https://world.example
WORLD_DEV           "1" on a developer's machine: API documentation, other local origins
DISCOGS_SIGN_IN     "off" closes the Discogs sign-in without a new deployment
WORLD_SECRET_KEY    Fernet key that encrypts the Discogs access of the visitors
DISCOWORLD_DATA     folder of the databases, data/ in the project when it is not set
DISCOWORLD_DB, DISCOWORLD_USERS_DB
                    the release and the visitor database, when they are not in that folder
"""

import os
from pathlib import Path
from urllib.parse import urlsplit

_PROJECT = Path(__file__).resolve().parent.parent.parent
DEV_ORIGINS = ("http://localhost:5173", "http://localhost:4173")
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def database(file_name: str, variable: str = "") -> Path:
    """Where a database lives: outside the folder of the site, on a server."""
    if path := os.environ.get(variable, "").strip():
        return Path(path)
    return Path(os.environ.get("DISCOWORLD_DATA", "").strip() or _PROJECT / "data") / file_name


def dev_mode() -> bool:
    return os.environ.get("WORLD_DEV", "").strip() == "1"


def site_origin() -> str | None:
    """Address of the site, or None when it is not set. https, except on this machine."""
    raw = (os.environ.get("WORLD_PUBLIC_ORIGIN") or os.environ.get("DISCOWORLD_ORIGIN", "")).strip().rstrip("/").lower()
    if not raw and dev_mode():
        raw = DEV_ORIGINS[0]
    try:
        parts = urlsplit(raw)
        allowed = parts.scheme == "https" or (
            parts.scheme == "http" and parts.hostname in _LOCAL_HOSTS
        )
    except ValueError:
        return None
    if not allowed or not parts.hostname or raw != f"{parts.scheme}://{parts.netloc}" or "@" in raw:
        return None
    return raw


def own_origins() -> set[str]:
    """Origins whose pages may change something."""
    origins = {site_origin()} | (set(DEV_ORIGINS) if dev_mode() else set())
    return {o for o in origins if o}


def sign_in_switched_off() -> bool:
    return os.environ.get("DISCOGS_SIGN_IN", "").strip().lower() in {"off", "0", "false", "no"}
