"""Visitor sessions and pending sign-ins, and the checks the routes ask for.

A session is 32 random bytes in a cookie the page's scripts cannot read. The
database only knows its SHA-256. It never travels in an address, a body or a log.
"""

import re
import secrets
import time
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request, Response

from . import crypto, discogs_client, settings
from .discogs_client import Access
from .limits import visitor_address
from .user_db import forget_freed_space, get_user_db

DAY = 86400
UNUSED_FOR = 30 * DAY
AT_MOST = 90 * DAY
SEEN_EVERY = 3600  # how precisely "last seen" is kept, to write rarely

PENDING_FOR = 600
MAX_PENDING = 1000

_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def _now() -> float:
    return time.time()


@dataclass(frozen=True)
class Visitor:
    id: int
    username: str
    avatar_url: str
    address: str
    _access: str | None

    def access(self) -> Access:
        """The visitor's Discogs access, to sign calls in their name."""
        pair = crypto.unseal(self._access)
        if not pair:
            raise connect_again()
        return Access(pair[0], pair[1], self.address)


def connect_again() -> HTTPException:
    """Discogs no longer accepts what the visitor gave us; their session here goes on."""
    return HTTPException(409, "Please connect your Discogs account again.")


# ---------------------------------------------------------------------------
# Cookies
# ---------------------------------------------------------------------------


def _cookie_name(name: str) -> str:
    # Browsers accept the __Host- prefix on https only, without a domain and
    # with Path=/: no other host can then set it.
    return f"__Host-{name}" if _https() else name


def _https() -> bool:
    return (settings.site_origin() or "https://").startswith("https://")


def _set_cookie(response: Response, name: str, value: str, max_age: float) -> None:
    response.set_cookie(
        _cookie_name(name), value, max_age=int(max_age), path="/",
        httponly=True, secure=_https(), samesite="lax",
    )


def _read_cookie(request: Request, name: str) -> str | None:
    """The value of the one cookie that has exactly this name.

    `request.cookies` drops spaces and similar characters around a name. For a
    browser they are part of it, so the promise of the prefix does not cover them.
    """
    start = _cookie_name(name) + "="
    values = [
        pair.removeprefix(start)
        for header in request.headers.getlist("cookie")
        for pair in header.split("; ")
        if pair.startswith(start)
    ]
    return values[0] if len(values) == 1 and _TOKEN.fullmatch(values[0]) else None


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------


def open_session(request: Request, response: Response, user_id: int) -> None:
    """Start a new session in this browser, in place of the one it had."""
    token, now = secrets.token_urlsafe(32), _now()
    previous = _read_cookie(request, "world_session")
    with get_user_db() as conn:
        conn.execute(
            "DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ? OR fingerprint = ?",
            (now, now - UNUSED_FOR, crypto.fingerprint(previous or "")),
        )
        conn.execute(
            "INSERT INTO sessions (fingerprint, user_id, created_at, last_seen_at, expires_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (crypto.fingerprint(token), user_id, now, now, now + AT_MOST),
        )
        conn.commit()
    _set_cookie(response, "world_session", token, AT_MOST)


def find_visitor(request: Request) -> Visitor | None:
    """The signed-in visitor of this request, if any."""
    token = _read_cookie(request, "world_session")
    if not token:
        return None
    fingerprint, now = crypto.fingerprint(token), _now()
    with get_user_db() as conn:
        row = conn.execute(
            "SELECT u.*, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id "
            "WHERE s.fingerprint = ? AND s.expires_at > ? AND s.last_seen_at > ?",
            (fingerprint, now, now - UNUSED_FOR),
        ).fetchone()
        if not row:
            return None
        if now - row["last_seen_at"] > SEEN_EVERY:
            conn.execute(
                "UPDATE sessions SET last_seen_at = ? WHERE fingerprint = ?", (now, fingerprint)
            )
            conn.commit()
    return Visitor(
        row["id"], row["discogs_username"], row["avatar_url"] or "",
        visitor_address(request), row["discogs_access"],
    )


def close_session(request: Request, response: Response) -> None:
    token = _read_cookie(request, "world_session")
    if token:
        with get_user_db() as conn:
            conn.execute("DELETE FROM sessions WHERE fingerprint = ?", (crypto.fingerprint(token),))
            conn.commit()
    _set_cookie(response, "world_session", "", 0)


def close_every_session(visitor: Visitor, response: Response) -> None:
    with get_user_db() as conn:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (visitor.id,))
        conn.commit()
    _set_cookie(response, "world_session", "", 0)


# ---------------------------------------------------------------------------
# Accounts
# ---------------------------------------------------------------------------


def _erase(conn, user_id: int) -> None:
    conn.execute("DELETE FROM user_collection WHERE user_id = ?", (user_id,))
    conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    conn.execute("DELETE FROM users WHERE id = ?", (user_id,))


def open_account(discogs_user_id: int, username: str, avatar_url: str, access: Access) -> int:
    """Create the account of this Discogs number, or refresh it. Returns our own number.

    The Discogs number is the account; its name is a label that can change and
    pass to somebody else. What we hold under that name for another number, or
    for none, is erased first.
    """
    with get_user_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        others = conn.execute(
            "SELECT id FROM users WHERE discogs_username = ? COLLATE NOCASE "
            "AND discogs_user_id IS NOT ?",
            (username, discogs_user_id),
        ).fetchall()
        for other in others:
            _erase(conn, other["id"])
        conn.execute(
            "INSERT INTO users (discogs_user_id, discogs_username, avatar_url, discogs_access) "
            "VALUES (?, ?, ?, ?) ON CONFLICT (discogs_user_id) DO UPDATE SET "
            "discogs_username = excluded.discogs_username, avatar_url = excluded.avatar_url, "
            "discogs_access = excluded.discogs_access",
            (discogs_user_id, username, avatar_url, crypto.seal(access.token, access.secret)),
        )
        user_id = conn.execute(
            "SELECT id FROM users WHERE discogs_user_id = ?", (discogs_user_id,)
        ).fetchone()["id"]
        conn.commit()
        if others:
            forget_freed_space(conn)
    return user_id


def delete_account(visitor: Visitor, response: Response) -> None:
    """Erase the account and everything stored with it."""
    with get_user_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        _erase(conn, visitor.id)
        conn.commit()
        forget_freed_space(conn)
    _set_cookie(response, "world_session", "", 0)


# ---------------------------------------------------------------------------
# Pending sign-ins
# ---------------------------------------------------------------------------


def remember_sign_in(response: Response, request_token: str, request_secret: str, return_to: str) -> None:
    """Keep what is needed to finish this sign-in, in this browser only."""
    browser, now = secrets.token_urlsafe(32), _now()
    with get_user_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM sign_ins WHERE created_at <= ?", (now - PENDING_FOR,))
        full = conn.execute("SELECT COUNT(*) FROM sign_ins").fetchone()[0] >= MAX_PENDING
        if not full:
            conn.execute(
                "INSERT OR REPLACE INTO sign_ins VALUES (?, ?, ?, ?, ?)",
                (crypto.fingerprint(request_token), crypto.fingerprint(browser),
                 crypto.seal(request_secret), return_to, now),
            )
        conn.commit()
    if full:
        raise HTTPException(
            503, "Sign-in is busy. Please try again in a moment.", headers={"Retry-After": "60"}
        )
    _set_cookie(response, "world_sign_in", browser, PENDING_FOR)


def take_sign_in(request: Request, request_token: str) -> tuple[str, str] | None:
    """(request secret, path to return to) of a pending sign-in, once.

    None when it is unknown, used, too old, or was started in another browser.
    """
    browser = _read_cookie(request, "world_sign_in")
    if not browser or not request_token:
        return None
    fingerprint = crypto.fingerprint(request_token)
    with get_user_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM sign_ins WHERE fingerprint = ?", (fingerprint,)).fetchone()
        conn.execute("DELETE FROM sign_ins WHERE fingerprint = ?", (fingerprint,))
        conn.commit()
    if not row or row["created_at"] <= _now() - PENDING_FOR:
        return None
    if not secrets.compare_digest(row["browser"], crypto.fingerprint(browser)):
        return None
    request_secret = crypto.unseal(row["request_secret"])
    return (request_secret[0], row["return_to"]) if request_secret else None


def forget_sign_in(response: Response) -> None:
    _set_cookie(response, "world_sign_in", "", 0)


# ---------------------------------------------------------------------------
# Route dependencies
# ---------------------------------------------------------------------------


def sign_in_available() -> bool:
    return (
        not settings.sign_in_switched_off()
        and settings.site_origin() is not None
        and discogs_client.oauth_configured()
        and crypto.ready()
    )


def sign_in_open() -> None:
    if not sign_in_available():
        raise HTTPException(404, "Not found")


def private(response: Response) -> None:
    """Answers about one visitor are never kept by a cache."""
    response.headers["Cache-Control"] = "no-store"


def signed_in(request: Request) -> Visitor:
    visitor = find_visitor(request)
    if visitor is None:
        raise HTTPException(401, "Please sign in.")
    return visitor


def own_pages_only(request: Request) -> None:
    """A request that changes something comes from a page of this site.

    Browsers send Origin with every PUT, POST and DELETE, and scripts cannot
    change it.
    """
    site = request.headers.get("sec-fetch-site", "same-origin")
    accepted = {"same-origin", "same-site"} if settings.dev_mode() else {"same-origin"}
    if request.headers.get("origin") not in settings.own_origins() or site not in accepted:
        raise HTTPException(403, "This request must come from the site itself.")


OPEN_AND_PRIVATE = [Depends(sign_in_open), Depends(private)]
