"""Sign-in with Discogs (OAuth 1.0a), the current visitor, and leaving."""

import logging
from urllib.parse import urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse

from .. import discogs_client, sessions, settings
from ..discogs_client import Access, DiscogsError
from ..limits import limited, too_many, visitor_address
from ..sessions import Visitor, own_pages_only, sign_in_open, signed_in

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/auth", tags=["auth"], dependencies=[Depends(sessions.private)])


@router.get("/config")
def sign_in_config():
    """Whether the interface may offer the Discogs sign-in."""
    return {"discogs": sessions.sign_in_available()}


# ---------------------------------------------------------------------------
# Sign-in
# ---------------------------------------------------------------------------


def _local_path(path: str) -> str:
    """`path` when it is a page of this site, the home page otherwise."""
    if (
        path.startswith("/")
        and not path.startswith(("//", "/api/"))
        and "\\" not in path
        and path.isprintable()
        and len(path) <= 2000
    ):
        return path
    return "/"


@router.get("/discogs/login", dependencies=[Depends(sign_in_open), Depends(limited("sign_in"))])
def discogs_login(request: Request, response: Response, return_to: str = Query("/")):
    """Prepare a sign-in and give the Discogs page where the visitor accepts it."""
    if request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
        raise HTTPException(403, "This request must come from the site itself.")
    try:
        token, secret, authorize_url = discogs_client.get_request_token(
            f"{settings.site_origin()}/api/auth/discogs/callback", visitor_address(request)
        )
    except DiscogsError as error:
        if error.status == 429:
            raise too_many(error.retry_after or 60)
        raise HTTPException(502, "Discogs does not answer. Please try again later.")
    sessions.remember_sign_in(response, token, secret, _local_path(return_to))
    return {"authorize_url": authorize_url}


def _back_to_site(path: str = "/", problem: str | None = None) -> RedirectResponse:
    """Send the browser back to the page it came from, saying what went wrong if anything."""
    if problem:
        parts = urlsplit(path)
        query = "&".join(filter(None, [parts.query, f"sign_in={problem}"]))
        path = urlunsplit(("", "", parts.path, query, parts.fragment))
    response = RedirectResponse(f"{settings.site_origin()}{path}", status_code=303)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    sessions.forget_sign_in(response)
    return response


@router.get(
    "/discogs/callback", dependencies=[Depends(sign_in_open), Depends(limited("sign_in_answer"))]
)
def discogs_callback(
    request: Request,
    oauth_token: str = Query("", max_length=200),
    oauth_verifier: str = Query("", max_length=200),
    denied: str = Query("", max_length=200),
):
    """Discogs sends the visitor back here, with a code or with a refusal."""
    pending = sessions.take_sign_in(request, denied or oauth_token)
    if pending is None:
        return _back_to_site(problem="expired")
    request_secret, return_to = pending
    if denied or not oauth_verifier:
        return _back_to_site(return_to, "cancelled")

    try:
        access = discogs_client.get_access_token(
            Access(oauth_token, request_secret, visitor_address(request)), oauth_verifier
        )
        identity = discogs_client.fetch_identity(access)
    except DiscogsError as error:
        logger.warning("Discogs sign-in not finished: %s", error)
        return _back_to_site(return_to, "failed")
    number, username = identity.get("id"), identity.get("username")
    if type(number) is not int or not 0 < number < 2**63:
        return _back_to_site(return_to, "failed")
    if not isinstance(username, str) or not 0 < len(username) <= 200:
        return _back_to_site(return_to, "failed")
    try:
        avatar_url = discogs_client.fetch_user_profile(username, access).get("avatar_url")
    except DiscogsError:
        avatar_url = None  # only a picture
    if not isinstance(avatar_url, str) or not avatar_url.startswith("https://"):
        avatar_url = ""

    user_id = sessions.open_account(number, username, avatar_url, access)
    response = _back_to_site(return_to)
    sessions.open_session(request, response, user_id)
    return response


# ---------------------------------------------------------------------------
# The current visitor
# ---------------------------------------------------------------------------


@router.get("/me")
def get_current_user(request: Request):
    """Name and picture of the signed-in visitor."""
    visitor = sessions.find_visitor(request)
    if visitor is None:
        return {"authenticated": False, "user": None}
    return {
        "authenticated": True,
        "user": {"discogs_username": visitor.username, "avatar_url": visitor.avatar_url},
    }


# Leaving stays possible when the sign-in is switched off.


@router.post("/logout", dependencies=[Depends(own_pages_only)])
def logout(request: Request, response: Response):
    """Close the session of this browser."""
    sessions.close_session(request, response)
    return {"status": "ok"}


@router.post("/logout-everywhere", dependencies=[Depends(own_pages_only)])
def logout_everywhere(response: Response, visitor: Visitor = Depends(signed_in)):
    """Close every session of this visitor."""
    sessions.close_every_session(visitor, response)
    return {"status": "ok"}


@router.delete("/me", dependencies=[Depends(own_pages_only)])
def delete_my_data(response: Response, visitor: Visitor = Depends(signed_in)):
    """Erase the account, its sessions and the copy of its collection and wantlist."""
    sessions.delete_account(visitor, response)
    return {"status": "deleted"}
