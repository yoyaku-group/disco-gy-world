"""Discogs API client with a shared call allowance and OAuth 1.0a support."""

import os
import secrets as _secrets
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import Any, NamedTuple
from urllib.parse import parse_qsl, quote

import httpx

from . import limits

# ---------------------------------------------------------------------------
# Credentials
# ---------------------------------------------------------------------------

_ENV_FILE = Path.home() / ".credentials" / "yoyaku" / "api-keys" / "discogs.env"


def _load_env() -> dict[str, str]:
    """Parse key=value from discogs.env."""
    env: dict[str, str] = {}
    if _ENV_FILE.exists():
        for line in _ENV_FILE.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


_env = _load_env()

# discogs.env carries the token under YOYAKU_DISCOGS_PERSONAL_TOKEN; there is no
# bare DISCOGS_TOKEN key in it, on this machine or on the server. Without the
# fallback every call goes out unauthenticated, which Discogs rate-limits to
# 25 req/min instead of 60 — and the allowance below counts on 60, so we would
# have been silently over budget rather than under it.
DISCOGS_TOKEN = (
    os.environ.get("DISCOGS_TOKEN")
    or _env.get("DISCOGS_TOKEN", "")
    or _env.get("YOYAKU_DISCOGS_PERSONAL_TOKEN", "")
)
DISCOGS_CONSUMER_KEY = os.environ.get("DISCOGS_CONSUMER_KEY") or _env.get(
    "DISCOGS_CONSUMER_KEY", ""
)
DISCOGS_CONSUMER_SECRET = os.environ.get("DISCOGS_CONSUMER_SECRET") or _env.get(
    "DISCOGS_CONSUMER_SECRET", ""
)
DISCOGS_USER_AGENT = (
    os.environ.get("DISCOGS_USER_AGENT")
    or _env.get("DISCOGS_USER_AGENT", "DiscoWorld/2.0 +https://github.com/benjaminbelaga/discoworld")
)
DISCOGS_API_URL = "https://api.discogs.com"

# OAuth 1.0a endpoints
REQUEST_TOKEN_URL = "https://api.discogs.com/oauth/request_token"
AUTHORIZE_URL = "https://www.discogs.com/oauth/authorize"
ACCESS_TOKEN_URL = "https://api.discogs.com/oauth/access_token"

# ---------------------------------------------------------------------------
# Call allowance — Discogs grants 60 calls a minute to our address, all visitors
# together
# ---------------------------------------------------------------------------

# A use stops when the calls of the last minute, of all uses together, reach its
# number: covers and collections leave some for sign-in and hearts.
CEILINGS = {
    "covers": 40,
    "collection": 46,  # one reading takes up to fifteen calls
    "account": 50,  # sign-in, wantlist changes
}
COVERS = 25  # covers alone never take more than half of it
# The same for one address. Whatever one visitor does, there is enough left for
# another one to sign in, open a genre and see recommendations.
VISITOR_CALLS = 30
VISITOR_COVERS = 15


class DiscogsError(Exception):
    """Discogs did not give a usable answer. Carries no address and no name."""

    def __init__(self, status: int | None = None, retry_after: float | None = None):
        super().__init__(f"Discogs answered {status or 'nothing usable'}")
        self.status = status
        self.retry_after = retry_after


class _Call(NamedTuple):
    moment: float
    use: str
    address: str


class Allowance:
    """Counts the calls of the last minute. Refuses at once, never waits."""

    def __init__(self):
        self._calls: deque[_Call] = deque()
        self._lock = Lock()

    def clear(self) -> None:
        with self._lock:
            self._calls.clear()

    def take(self, use: str, address: str) -> None:
        """Count one call caused by the visitor at this address, or raise a DiscogsError."""
        now = limits._now()
        with self._lock:
            while self._calls and self._calls[0].moment <= now - 60:
                self._calls.popleft()
            everyone = list(self._calls)
            visitor = [call for call in everyone if call.address == address]
            rules = [(everyone, CEILINGS[use]), (visitor, VISITOR_CALLS)]
            if use == "covers":
                rules += [
                    ([call for call in calls if call.use == use], most)
                    for calls, most in ((everyone, COVERS), (visitor, VISITOR_COVERS))
                ]
            # For each number reached, the call that has to leave before one more fits.
            waits = [
                calls[-most].moment + 60 - now for calls, most in rules if len(calls) >= most
            ]
            if waits:
                raise DiscogsError(429, retry_after=max(waits))
            self._calls.append(_Call(now, use, address))


allowance = Allowance()

# ---------------------------------------------------------------------------
# Client
# ---------------------------------------------------------------------------


def _send(
    use: str,
    address: str,
    method: str,
    url: str,
    authorization: str = "",
    params: dict[str, Any] | None = None,
) -> httpx.Response:
    """One call to Discogs. Every failure becomes a DiscogsError."""
    allowance.take(use, address)
    headers = {
        "User-Agent": DISCOGS_USER_AGENT,
        "Accept": "application/vnd.discogs.v2.discogs+json",
    }
    if authorization:
        headers["Authorization"] = authorization
    try:
        resp = httpx.request(method, url, params=params, headers=headers, timeout=10.0)
    except httpx.HTTPError:
        raise DiscogsError() from None
    if resp.status_code == 429:
        raise DiscogsError(429, retry_after=60)
    if not resp.is_success:
        raise DiscogsError(resp.status_code)
    return resp


def _json(resp: httpx.Response) -> dict:
    try:
        data = resp.json()
    except ValueError:
        raise DiscogsError() from None
    if not isinstance(data, dict):
        raise DiscogsError()
    return data


def fetch_release(release_id: int, address: str) -> dict:
    """A public release, read with the site's own token for the visitor at this address."""
    authorization = f"Discogs token={DISCOGS_TOKEN}" if DISCOGS_TOKEN else ""
    return _json(
        _send("covers", address, "GET", f"{DISCOGS_API_URL}/releases/{release_id}", authorization)
    )


# ---------------------------------------------------------------------------
# OAuth 1.0a helpers — requires DISCOGS_CONSUMER_KEY & DISCOGS_CONSUMER_SECRET
#
# Discogs officially supports the PLAINTEXT signature method over HTTPS
# (oauth_signature = "consumer_secret&token_secret"), which lets us sign
# requests with stdlib + httpx only. The previous implementation imported
# requests_oauthlib lazily — a dependency that was absent from
# requirements.txt AND from the production host, so every OAuth login
# 502'd at import time.
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Access:
    """What signs a call in a visitor's name, and the address that causes the call."""

    token: str = field(repr=False)
    secret: str = field(repr=False)
    address: str


def oauth_configured() -> bool:
    """Return True if OAuth 1.0a consumer credentials are set."""
    return bool(DISCOGS_CONSUMER_KEY and DISCOGS_CONSUMER_SECRET)


def _oauth_header(
    token: str = "",
    token_secret: str = "",
    callback: str | None = None,
    verifier: str | None = None,
) -> str:
    """Build a PLAINTEXT-signed OAuth 1.0a Authorization header."""
    parts: dict[str, str] = {
        "oauth_consumer_key": DISCOGS_CONSUMER_KEY,
        "oauth_nonce": _secrets.token_hex(16),
        "oauth_signature": f"{DISCOGS_CONSUMER_SECRET}&{token_secret}",
        "oauth_signature_method": "PLAINTEXT",
        "oauth_timestamp": str(int(time.time())),
    }
    if token:
        parts["oauth_token"] = token
    if callback:
        parts["oauth_callback"] = callback
    if verifier:
        parts["oauth_verifier"] = verifier
    return "OAuth " + ", ".join(
        f'{k}="{quote(v, safe="")}"' for k, v in parts.items()
    )


def oauth_request(
    method: str,
    url: str,
    access: Access,
    callback: str | None = None,
    verifier: str | None = None,
    params: dict[str, Any] | None = None,
    use: str = "account",
) -> httpx.Response:
    """Perform an OAuth 1.0a signed request against Discogs."""
    authorization = _oauth_header(
        token=access.token, token_secret=access.secret, callback=callback, verifier=verifier
    )
    return _send(use, access.address, method, url, authorization, params)


def _token_pair(resp: httpx.Response) -> tuple[str, str]:
    data = dict(parse_qsl(resp.text))
    try:
        return data["oauth_token"], data["oauth_token_secret"]
    except KeyError:
        raise DiscogsError() from None


def get_request_token(callback_url: str, address: str) -> tuple[str, str, str]:
    """Step 1: Get a request token from Discogs.

    Returns (request_token, request_secret, authorize_url).
    """
    token, secret = _token_pair(
        oauth_request("GET", REQUEST_TOKEN_URL, Access("", "", address), callback=callback_url)
    )
    return token, secret, f"{AUTHORIZE_URL}?oauth_token={quote(token, safe='')}"


def get_access_token(request: Access, oauth_verifier: str) -> Access:
    """Step 2: Exchange request token + verifier for the visitor's access."""
    pair = _token_pair(
        oauth_request("POST", ACCESS_TOKEN_URL, request, verifier=oauth_verifier)
    )
    return Access(*pair, request.address)


# ---------------------------------------------------------------------------
# Calls in the visitor's name, signed with the access the visitor gave us
# ---------------------------------------------------------------------------


def _user_url(username: str, rest: str = "") -> str:
    return f"{DISCOGS_API_URL}/users/{quote(username, safe='')}{rest}"


def fetch_identity(access: Access) -> dict:
    return _json(oauth_request("GET", f"{DISCOGS_API_URL}/oauth/identity", access))


def fetch_user_profile(username: str, access: Access) -> dict:
    return _json(oauth_request("GET", _user_url(username), access))


def _fetch_pages(url, name, params, access: Access, max_pages: int) -> list[dict]:
    items: list[dict] = []
    for page in range(1, max_pages + 1):
        data = _json(oauth_request(
            "GET", url, access,
            params={**params, "page": page, "per_page": 100}, use="collection",
        ))
        items.extend(data.get(name) or [])
        if page >= (data.get("pagination") or {}).get("pages", 1):
            break
    return items


def fetch_collection(username: str, access: Access, max_pages: int) -> list[dict]:
    """The most recent releases of the visitor's collection, all folders."""
    return _fetch_pages(
        _user_url(username, "/collection/folders/0/releases"), "releases",
        {"sort": "added", "sort_order": "desc"}, access, max_pages,
    )


def fetch_wantlist(username: str, access: Access, max_pages: int) -> list[dict]:
    return _fetch_pages(_user_url(username, "/wants"), "wants", {}, access, max_pages)


def add_want(username: str, release_id: int, access: Access) -> None:
    """Add a release to the visitor's Discogs wantlist."""
    oauth_request("PUT", _user_url(username, f"/wants/{release_id}"), access)


def remove_want(username: str, release_id: int, access: Access) -> None:
    """Remove a release from the visitor's Discogs wantlist."""
    oauth_request("DELETE", _user_url(username, f"/wants/{release_id}"), access)
