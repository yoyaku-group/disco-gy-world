"""A small Discogs, in memory: sign-in, identity, collection, wantlist, releases.

It answers the requests httpx would send, checks how they are signed, and
remembers them, so a test can say what the API asked for and as whom.
"""

import json
import re
import secrets
from urllib.parse import parse_qsl, unquote, urlencode

import httpx

CONSUMER_KEY = "fake-consumer-key"
CONSUMER_SECRET = "fake-consumer-secret"


class FakeDiscogs:
    def __init__(self):
        self.request_tokens: dict[str, dict] = {}
        self.access_tokens: dict[str, dict] = {}
        self.numbers: dict[str, int] = {}  # username -> account number
        self.collections: dict[str, list[dict]] = {}
        self.wants: dict[str, list[dict]] = {}
        self.releases: dict[int, dict] = {}
        self.requests: list[httpx.Request] = []
        self.fail: dict[str, int] = {}  # path fragment -> status to answer

    # -- what the visitor does on discogs.com -------------------------------

    def approve(self, authorize_url: str, username: str) -> str:
        """The visitor accepts. Returns the address Discogs sends the browser to."""
        token = dict(parse_qsl(httpx.URL(authorize_url).query.decode()))["oauth_token"]
        pending = self.request_tokens[token]
        pending.update(username=username, verifier="verifier-" + secrets.token_hex(8))
        query = urlencode({"oauth_token": token, "oauth_verifier": pending["verifier"]})
        return f"{pending['callback']}?{query}"

    def refuse(self, authorize_url: str) -> str:
        token = dict(parse_qsl(httpx.URL(authorize_url).query.decode()))["oauth_token"]
        return f"{self.request_tokens[token]['callback']}?{urlencode({'denied': token})}"

    # -- what the API asks --------------------------------------------------

    def paths(self) -> list[str]:
        return [f"{r.method} {r.url.path}" for r in self.requests]

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.discogs.com" and request.url.scheme == "https"
        self.requests.append(request)
        path = request.url.raw_path.decode().partition("?")[0]
        for fragment, status in self.fail.items():
            if fragment in path:
                return httpx.Response(status, json={"message": "fake failure"})

        if path == "/oauth/request_token":
            return self._request_token(self._oauth(request))
        if path == "/oauth/access_token":
            return self._access_token(self._oauth(request))
        if match := re.fullmatch(r"/releases/(\d+)", path):
            found = self.releases.get(int(match[1]))
            return httpx.Response(200, json=found) if found else httpx.Response(404, json={})

        username = self._signed_in_as(request)
        if username is None:
            return httpx.Response(401, json={"message": "You must authenticate."})
        if path == "/oauth/identity":
            number = self.numbers.setdefault(username, 1000 + len(self.numbers))
            return httpx.Response(200, json={
                "id": number, "username": username, "consumer_name": "DiscoWorld",
                "resource_url": f"https://api.discogs.com/users/{username}",
            })
        owner, _, rest = path.removeprefix("/users/").partition("/")
        owner = unquote(owner)
        if not rest:
            return httpx.Response(200, json={"avatar_url": f"https://i.discogs.com/{owner}.jpg"})
        if owner != username:
            return httpx.Response(403, json={"message": "Not your account."})
        if rest == "collection/folders/0/releases":
            return self._page(request, "releases", self.collections.get(owner, []))
        if rest == "wants":
            return self._page(request, "wants", self.wants.get(owner, []))
        release_id = int(rest.removeprefix("wants/"))
        wants = self.wants.setdefault(owner, [])
        if request.method == "PUT":
            wants.append({"id": release_id})
            return httpx.Response(201, json={"id": release_id})
        if release_id not in [w["id"] for w in wants]:
            return httpx.Response(404, json={})
        self.wants[owner] = [w for w in wants if w["id"] != release_id]
        return httpx.Response(204)

    # -- details ------------------------------------------------------------

    def _oauth(self, request) -> dict[str, str]:
        header = request.headers.get("authorization", "")
        if not header.startswith("OAuth "):
            return {}
        parts = (part.split("=", 1) for part in header[len("OAuth "):].split(", "))
        fields = {name: unquote(value.strip('"')) for name, value in parts}
        assert fields["oauth_consumer_key"] == CONSUMER_KEY
        return fields

    def _signed_in_as(self, request) -> str | None:
        fields = self._oauth(request)
        access = self.access_tokens.get(fields.get("oauth_token", ""))
        if not access or fields["oauth_signature"] != f"{CONSUMER_SECRET}&{access['secret']}":
            return None
        return access["username"]

    def _request_token(self, fields) -> httpx.Response:
        token, secret = "request-" + secrets.token_hex(8), "request-secret-" + secrets.token_hex(8)
        self.request_tokens[token] = {"secret": secret, "callback": fields["oauth_callback"]}
        return httpx.Response(200, text=urlencode({"oauth_token": token, "oauth_token_secret": secret}))

    def _access_token(self, fields) -> httpx.Response:
        pending = self.request_tokens.pop(fields.get("oauth_token", ""), None)
        if (
            not pending
            or pending.get("verifier") != fields.get("oauth_verifier")
            or fields["oauth_signature"] != f"{CONSUMER_SECRET}&{pending['secret']}"
        ):
            return httpx.Response(401, text="Invalid verifier")
        token, secret = "access-" + secrets.token_hex(8), "access-secret-" + secrets.token_hex(8)
        self.access_tokens[token] = {"secret": secret, "username": pending["username"]}
        return httpx.Response(200, text=urlencode({"oauth_token": token, "oauth_token_secret": secret}))

    def _page(self, request, name, items) -> httpx.Response:
        page, per_page = int(request.url.params["page"]), int(request.url.params["per_page"])
        body = {
            "pagination": {"pages": max(1, -(-len(items) // per_page)), "items": len(items)},
            name: items[(page - 1) * per_page: page * per_page],
        }
        return httpx.Response(200, text=json.dumps(body))
