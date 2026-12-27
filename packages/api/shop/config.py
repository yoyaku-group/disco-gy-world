"""Settings of the shop package. Every value has a safe default (see README.md)."""

import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

logger = logging.getLogger(__name__)

USER_AGENT = "YOYAKU-World/1.0 (+https://world.yoyaku.io)"
DEFAULT_BASE_URL = "https://yoyaku.io"
DEFAULT_AUDIO_HOSTS = "yoyaku.io,yydistribution.ams3.cdn.digitaloceanspaces.com"
# The shop's own sound server: it plays the excerpts that a supplier keeps (audio_suppliers).
DEFAULT_AUDIO_RELAY = "label.yoyaku.fr"
# data/ is the folder that survives a redeploy (it is mounted in compose.yml);
# data/processed/ is already left out of git and of the image.
DEFAULT_SNAPSHOT = (
    Path(__file__).resolve().parent.parent.parent.parent
    / "data" / "processed" / "shop_catalogue.json"
)

# From the most to the least restrictive.
MODES = ("off", "preview", "on")


def parse_mode(value: object) -> str:
    """A known mode, or "off" for anything else."""
    text = value.strip().lower() if isinstance(value, str) else ""
    return text if text in MODES else "off"


def most_restrictive(*modes: str) -> str:
    return min(modes, key=MODES.index)


def own_mode() -> str:
    """World's own switch, read again at each request.

    SHOP_MODE and SHOP_MODE_FILE can both be set: the most restrictive wins.
    Neither set, unknown word, missing or unreadable file: "off".
    """
    modes = []
    if "SHOP_MODE" in os.environ:
        modes.append(parse_mode(os.environ["SHOP_MODE"]))
    path = os.environ.get("SHOP_MODE_FILE")
    if path:
        try:
            with open(path, encoding="utf-8") as f:
                modes.append(parse_mode(f.read(64)))
        except (OSError, ValueError):
            modes.append("off")
    return most_restrictive(*modes) if modes else "off"


def _number(name: str, default: float, low: float, high: float) -> float:
    """An environment number kept inside sane bounds; a typo gives the default."""
    raw = os.environ.get(name)
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        value = float("nan")
    if not low <= value <= high:
        logger.warning("%s=%r is not between %s and %s: using %s", name, raw, low, high, default)
        return default
    return value


def _hosts(name: str, default: str) -> frozenset:
    listed = os.environ.get(name) or default
    return frozenset(h.strip().lower() for h in listed.split(",") if h.strip())


def _base_url() -> str:
    """Address of the shop: https, or http on this machine for tests. "" if invalid."""
    url = os.environ.get("SHOP_BASE_URL") or DEFAULT_BASE_URL
    try:
        parts = urlsplit(url)
        host, _ = parts.hostname, parts.port
    except ValueError:
        parts, host = None, None
    local = host in ("127.0.0.1", "localhost")
    if host and not parts.username and (
        parts.scheme == "https" or (parts.scheme == "http" and local)
    ):
        return f"{parts.scheme}://{parts.netloc}"
    logger.warning("SHOP_BASE_URL is not a usable https address: the shop is not read")
    return ""


@dataclass(frozen=True)
class ShopSettings:
    # False = nobody configured the shop here (a fork, a laptop, CI): never call it.
    enabled: bool = False
    base_url: str = DEFAULT_BASE_URL
    snapshot: Path = DEFAULT_SNAPSHOT
    read_every: float = 600
    page_timeout: float = 20
    calls_per_second: float = 4
    stale_after: float = 3600
    min_ratio: float = 0.6
    live_memory: float = 10
    live_timeout: float = 4
    live_gap: float = 0.5
    breaker_failures: int = 5
    breaker_pause: float = 30
    tracks_memory: float = 86400
    # "No excerpt" ends when the shop adds a file: asked again sooner.
    silence_memory: float = 3 * 3600
    tracks_per_minute: int = 600
    tracks_per_visitor: int = 120
    tracks_ahead: int = 3
    audio_hosts: frozenset = field(
        default_factory=lambda: frozenset(DEFAULT_AUDIO_HOSTS.split(","))
    )
    audio_suppliers: frozenset = frozenset()
    audio_relay: str = DEFAULT_AUDIO_RELAY

    @property
    def heard_on(self) -> list:
        """The servers whose excerpts can be played. Once they change, a silent record is asked again."""
        return sorted(self.audio_hosts | self.audio_suppliers)

    @property
    def tracks_file(self) -> Path:
        """The excerpts already heard of: a restart does not ask for them again."""
        return self.snapshot.with_name(f"{self.snapshot.stem}_tracks.json")

    @classmethod
    def from_env(cls) -> "ShopSettings":
        base_url = _base_url()
        configured = any(
            os.environ.get(name) for name in ("SHOP_MODE", "SHOP_MODE_FILE", "SHOP_BASE_URL")
        )
        return cls(
            enabled=bool(configured and base_url),
            base_url=base_url or DEFAULT_BASE_URL,
            snapshot=Path(os.environ.get("SHOP_SNAPSHOT") or DEFAULT_SNAPSHOT),
            read_every=_number("SHOP_READ_EVERY", 600, 1, 86400),
            page_timeout=_number("SHOP_PAGE_TIMEOUT", 20, 1, 120),
            calls_per_second=_number("SHOP_CALLS_PER_SECOND", 4, 0.1, 100),
            stale_after=_number("SHOP_STALE_AFTER", 3600, 1, 86400),
            min_ratio=_number("SHOP_MIN_RATIO", 0.6, 0, 1),
            live_memory=_number("SHOP_LIVE_MEMORY", 10, 0, 300),
            live_timeout=_number("SHOP_LIVE_TIMEOUT", 4, 0.1, 30),
            live_gap=_number("SHOP_LIVE_GAP", 0.5, 0, 10),
            breaker_failures=int(_number("SHOP_BREAKER_FAILURES", 5, 1, 100)),
            breaker_pause=_number("SHOP_BREAKER_PAUSE", 30, 0, 3600),
            tracks_memory=_number("SHOP_TRACKS_MEMORY", 86400, 0, 7 * 86400),
            silence_memory=_number("SHOP_SILENCE_MEMORY", 3 * 3600, 0, 7 * 86400),
            tracks_per_minute=int(_number("SHOP_TRACKS_PER_MINUTE", 600, 1, 6000)),
            tracks_per_visitor=int(_number("SHOP_TRACKS_PER_VISITOR", 120, 1, 6000)),
            tracks_ahead=int(_number("SHOP_TRACKS_AHEAD", 3, 0, 100)),
            audio_hosts=_hosts("SHOP_AUDIO_HOSTS", DEFAULT_AUDIO_HOSTS),
            audio_suppliers=_hosts("SHOP_AUDIO_SUPPLIERS", ""),
            audio_relay=(os.environ.get("SHOP_AUDIO_RELAY") or DEFAULT_AUDIO_RELAY).strip().lower(),
        )
