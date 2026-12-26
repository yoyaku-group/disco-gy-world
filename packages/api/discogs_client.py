"""Discogs API client with a shared call allowance and OAuth 1.0a support."""

import os
import secrets as _secrets
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import NamedTuple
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

DISCOGS_CONSUMER_KEY = os.environ.get("DISCOGS_CONSUMER_KEY") or _env.get(
    "DISCOGS_CONSUMER_KEY", ""
)
DISCOGS_CONSUMER_SECRET = os.environ.get("DISCOGS_CONSUMER_SECRET") or _env.get(
    "DISCOGS_CONSUMER_SECRET", ""
)
DISCOGS_USER_AGENT = (
    os.environ.get("DISCOGS_USER_AGENT")
    or _env.get("DISCOGS_USER_AGENT", "DiscoWorld/2.0 +https://github.com/yoyaku-group/disco-gy-world")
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

# The calls of the last minute, of all visitors together, stop at this number.
CEILING = 50
# The same for one address. Whatever one visitor does, there is enough left for
# another one to sign in.
VISITOR_CALLS = 30


class DiscogsError(Exception):
    """Discogs did not give a usable answer. Carries no address and no name."""

    def __init__(self, status: int | None = None, retry_after: float | None = None):
        super().__init__(f"Discogs answered {status or 'nothing usable'}")
        self.status = status
        self.retry_after = retry_after


class _Call(NamedTuple):
    moment: float
    address: str


class Allowance:
    """Counts the calls of the last minute. Refuses at once, never waits."""

    def __init__(self):
        self._calls: deque[_Call] = deque()
        self._lock = Lock()

    def clear(self) -> None:
        with self._lock:
            self._calls.clear()

    def take(self, address: str) -> None:
        """Count one call caused by the visitor at this address, or raise a DiscogsError."""
        now = limits._now()
        with self._lock:
            while self._calls and self._calls[0].moment <= now - 60:
                self._calls.popleft()
            everyone = list(self._calls)
            visitor = [call for call in everyone if call.address == address]
            rules = [(everyone, CEILING), (visitor, VISITOR_CALLS)]
            # For each number reached, the call that has to leave before one more fits.
            waits = [
                calls[-most].moment + 60 - now for calls, most in rules if len(calls) >= most
            ]
            if waits:
                raise DiscogsError(429, retry_after=max(waits))
            self._calls.append(_Call(now, address))


allowance = Allowance()

# ---------------------------------------------------------------------------
# Client
# ---------------------------------------------------------------------------


def _send(
    address: str,
    method: str,
    url: str,
    authorization: str = "",
) -> httpx.Response:
    """One call to Discogs. Every failure becomes a DiscogsError."""
    allowance.take(address)
    headers = {
        "User-Agent": DISCOGS_USER_AGENT,
        "Accept": "application/vnd.discogs.v2.discogs+json",
    }
    if authorization:
        headers["Authorization"] = authorization
    try:
        resp = httpx.request(method, url, headers=headers, timeout=10.0)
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
) -> httpx.Response:
    """Perform an OAuth 1.0a signed request against Discogs."""
    authorization = _oauth_header(
        token=access.token, token_secret=access.secret, callback=callback, verifier=verifier
    )
    return _send(access.address, method, url, authorization)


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
