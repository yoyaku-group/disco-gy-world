"""Sign-in with Discogs, the session it opens, and how a visitor leaves."""

import logging
import re

import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException

from packages.api import discogs_client, sessions, user_db
from packages.api.tests.conftest import SITE

SESSION_COOKIE = "__Host-world_session"
SIGN_IN_COOKIE = "__Host-world_sign_in"


def rows(sql, *params):
    with user_db.get_user_db() as conn:
        return [tuple(r) for r in conn.execute(sql, params)]


def keep_a_record(user_id, release_id):
    """A row as earlier versions kept them: it still goes with its account."""
    with user_db.get_user_db() as conn:
        conn.execute(
            "INSERT INTO user_collection (user_id, release_id, discogs_release_id) VALUES (?, ?, ?)",
            (user_id, release_id, release_id))
        conn.commit()


def kept_access():
    """The one visitor of the database, as a route would find them."""
    [(number, sealed)] = rows("SELECT id, discogs_access FROM users")
    return sessions.Visitor(number, "digger", "", "203.0.113.7", sealed)


def set_cookie(answer, name):
    [line] = [c for c in answer.headers.get_list("set-cookie") if c.startswith(name + "=")]
    value, *attributes = line.split("; ")
    return value.split("=", 1)[1], {a.lower() for a in attributes}


@pytest.fixture()
def clock(monkeypatch):
    """A clock the test moves by hand."""
    now = [1_800_000_000.0]
    monkeypatch.setattr(sessions, "_now", lambda: now[0])

    def forward(**amount):
        now[0] += sum(
            value * {"seconds": 1, "minutes": 60, "days": 86400}[unit]
            for unit, value in amount.items()
        )

    return forward


class TestWholeSignIn:
    def test_from_the_button_to_the_name(self, discogs, new_browser):
        browser = new_browser()
        assert browser.get("/api/auth/config").json() == {"discogs": True}
        assert browser.me == {"authenticated": False, "user": None}

        authorize_url = browser.start()
        assert authorize_url.startswith("https://www.discogs.com/oauth/authorize?oauth_token=")
        answer = browser.follow(discogs.approve(authorize_url, "digger"))

        assert answer.status_code == 303
        assert answer.headers["location"] == f"{SITE}/"
        assert browser.me["authenticated"] is True
        assert browser.me["user"] == {
            "discogs_username": "digger", "avatar_url": "https://i.discogs.com/digger.jpg",
        }

    def test_the_session_cookie(self, discogs, new_browser):
        value, attributes = set_cookie(new_browser().sign_in(discogs, "digger"), SESSION_COOKIE)
        assert re.fullmatch(r"[A-Za-z0-9_-]{43}", value)
        assert {"httponly", "secure", "samesite=lax", "path=/"} <= attributes
        assert not any(a.startswith("domain") for a in attributes)

    def test_plain_http_is_for_a_local_site_only(self, discogs, new_browser, monkeypatch):
        monkeypatch.setenv("DISCOWORLD_ORIGIN", "http://localhost:5173")
        browser = new_browser()
        browser.base_url = "http://localhost:5173"
        _, attributes = set_cookie(browser.sign_in(discogs, "digger"), "world_session")
        assert "httponly" in attributes and "secure" not in attributes
        monkeypatch.setenv("DISCOWORLD_ORIGIN", "http://world.example")
        assert browser.get("/api/auth/config").json() == {"discogs": False}

    def test_signing_in_again_opens_a_new_session(self, discogs, new_browser):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        first = browser.cookies[SESSION_COOKIE]
        browser.sign_in(discogs, "digger")
        assert browser.cookies[SESSION_COOKIE] != first
        assert rows("SELECT COUNT(*) FROM users") == [(1,)]
        old = new_browser()
        old.cookies.set(SESSION_COOKIE, first)
        assert old.me["authenticated"] is False

    def test_the_visitor_says_no_on_discogs(self, discogs, new_browser):
        browser = new_browser()
        answer = browser.follow(discogs.refuse(browser.start(return_to="/?genre=techno")))
        assert answer.headers["location"] == f"{SITE}/?genre=techno&sign_in=cancelled"
        assert browser.me["authenticated"] is False
        assert rows("SELECT COUNT(*) FROM sign_ins") == [(0,)]

    def test_discogs_fails_at_the_last_step(self, discogs, new_browser):
        browser = new_browser()
        address = discogs.approve(browser.start(), "digger")
        discogs.fail["/oauth/identity"] = 500
        answer = browser.follow(address)
        assert answer.headers["location"] == f"{SITE}/?sign_in=failed"
        assert browser.me["authenticated"] is False

    def test_discogs_does_not_answer_at_the_start(self, discogs, new_browser):
        discogs.fail["/oauth/request_token"] = 500
        answer = new_browser().get("/api/auth/discogs/login")
        assert answer.status_code == 502
        assert "discogs.com" not in answer.text and "500" not in answer.text


class TestAccounts:
    """A Discogs account is its number; its name is only what the visitor sees."""

    def test_a_new_name_is_the_same_account(self, discogs, new_browser):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        [(number,)] = rows("SELECT id FROM users")
        discogs.numbers["archivist"] = discogs.numbers["digger"]
        phone = new_browser()
        phone.sign_in(discogs, "archivist")
        assert rows("SELECT discogs_username FROM users") == [("archivist",)]
        assert rows("SELECT id FROM users") == [(number,)]
        assert browser.me["user"]["discogs_username"] == "archivist"

    @pytest.mark.parametrize("name", ["digger", "Digger"])
    def test_a_name_that_passes_to_somebody_else(self, discogs, new_browser, name):
        before, friend, after = new_browser(), new_browser(), new_browser()
        before.sign_in(discogs, "digger")
        friend.sign_in(discogs, "friend")
        [(old_id,)] = rows("SELECT id FROM users WHERE discogs_username = 'digger'")
        keep_a_record(old_id, 1005)

        discogs.numbers[name] = 777
        after.sign_in(discogs, name)
        assert after.me["user"]["discogs_username"] == name
        # Nothing is left of the first account, and its session ends with it.
        assert before.me["authenticated"] is False
        assert before.post("/api/auth/logout-everywhere").status_code == 401
        assert rows("SELECT COUNT(*) FROM users WHERE id = ?", old_id) == [(0,)]
        assert rows("SELECT COUNT(*) FROM sessions WHERE user_id = ?", old_id) == [(0,)]
        assert rows("SELECT COUNT(*) FROM user_collection") == [(0,)]
        assert friend.me["authenticated"] is True

    @pytest.mark.parametrize("identity", [
        {"username": "digger"}, {"id": None, "username": "digger"}, {"id": "12", "username": "digger"},
        {"id": True, "username": "digger"}, {"id": 0, "username": "digger"},
        {"id": 2**70, "username": "digger"}, {"id": 12}, {"id": 12, "username": ""},
    ])
    def test_an_unusable_identity(self, discogs, new_browser, monkeypatch, identity):
        monkeypatch.setattr(discogs_client, "fetch_identity", lambda *_: identity)
        browser = new_browser()
        answer = browser.sign_in(discogs, "digger")
        assert answer.headers["location"] == f"{SITE}/?sign_in=failed"
        assert browser.me["authenticated"] is False
        assert rows("SELECT COUNT(*) FROM users") == [(0,)]


class TestReturnAddress:
    def test_a_local_path_is_kept(self, discogs, new_browser):
        answer = new_browser().sign_in(discogs, "digger", return_to="/?view=earth&year=1994")
        assert answer.headers["location"] == f"{SITE}/?view=earth&year=1994"

    @pytest.mark.parametrize("path", [
        "https://other.example/", "//other.example/", "/\\other.example", "\\\\other.example",
        "javascript:alert(1)", "other.example", "/a\r\nSet-Cookie: a=b", "/a\tb", "", "/" + "a" * 3000,
        "/api/auth/me",
    ])
    def test_anything_else_becomes_the_home_page(self, discogs, new_browser, path):
        answer = new_browser().sign_in(discogs, "digger", return_to=path)
        assert answer.headers["location"] == f"{SITE}/"

    def test_nothing_in_the_request_moves_it(self, discogs, new_browser):
        browser = new_browser()
        started = browser.get(
            "/api/auth/discogs/login",
            params={"callback_url": "https://other.example/", "frontend_url": "https://other.example"},
            headers={"Host": "other.example", "X-Forwarded-Host": "other.example"},
        )
        address = discogs.approve(started.json()["authorize_url"], "digger")
        assert address.startswith(f"{SITE}/api/auth/discogs/callback?")
        answer = browser.follow(address + "&frontend_url=https://other.example&return_to=//other.example")
        assert answer.headers["location"] == f"{SITE}/"


class TestPendingSignIn:
    def test_another_browser_cannot_finish_it(self, discogs, new_browser):
        first, second = new_browser(), new_browser()
        address = discogs.approve(first.start(), "digger")
        answer = second.follow(address)
        assert answer.headers["location"] == f"{SITE}/?sign_in=expired"
        assert SESSION_COOKIE not in answer.headers.get("set-cookie", "")
        assert second.me["authenticated"] is False
        assert "POST /oauth/access_token" not in discogs.paths()

    def test_another_browser_with_its_own_pending_sign_in_cannot_either(self, discogs, new_browser):
        first, second = new_browser(), new_browser()
        address = discogs.approve(first.start(), "digger")
        second.start()
        assert second.follow(address).headers["location"] == f"{SITE}/?sign_in=expired"
        assert second.me["authenticated"] is False

    def test_it_is_used_once(self, discogs, new_browser):
        browser = new_browser()
        address = discogs.approve(browser.start(), "digger")
        pending_cookie = browser.cookies[SIGN_IN_COOKIE]
        assert browser.follow(address).headers["location"] == f"{SITE}/"
        again = new_browser()
        again.cookies.set(SIGN_IN_COOKIE, pending_cookie)
        assert again.follow(address).headers["location"] == f"{SITE}/?sign_in=expired"
        assert again.me["authenticated"] is False

    def test_it_lives_ten_minutes(self, discogs, new_browser, clock):
        browser = new_browser()
        address = discogs.approve(browser.start(), "digger")
        clock(minutes=9)
        assert browser.follow(address).headers["location"] == f"{SITE}/"
        address = discogs.approve(browser.start(), "digger")
        clock(minutes=11)
        assert browser.follow(address).headers["location"] == f"{SITE}/?sign_in=expired"

    def test_unknown_or_missing_answers(self, discogs, new_browser):
        for query in ("", "?oauth_token=unknown&oauth_verifier=x", "?oauth_token=unknown", "?denied=unknown"):
            answer = new_browser().follow("/api/auth/discogs/callback" + query)
            assert answer.headers["location"] == f"{SITE}/?sign_in=expired"
        assert discogs.requests == []

    def test_the_store_has_a_maximum_size(self, discogs, new_browser, monkeypatch, clock):
        monkeypatch.setattr(sessions, "MAX_PENDING", 3)
        for _ in range(3):
            new_browser().start()
        full = new_browser().get("/api/auth/discogs/login")
        assert full.status_code == 503 and int(full.headers["retry-after"]) > 0
        assert rows("SELECT COUNT(*) FROM sign_ins") == [(3,)]
        clock(minutes=11)
        new_browser().start()
        assert rows("SELECT COUNT(*) FROM sign_ins") == [(1,)]

    def test_the_cookie_that_ties_it_to_the_browser(self, discogs, new_browser):
        answer = new_browser().get("/api/auth/discogs/login")
        _, attributes = set_cookie(answer, SIGN_IN_COOKIE)
        assert {"httponly", "secure", "samesite=lax", "path=/", "max-age=600"} <= attributes

    def test_another_site_cannot_start_one(self, discogs, new_browser):
        answer = new_browser().get(
            "/api/auth/discogs/login", headers={"Sec-Fetch-Site": "cross-site"})
        assert answer.status_code == 403
        assert discogs.requests == []


class TestSessionLifetime:
    def test_thirty_days_without_a_visit(self, discogs, new_browser, clock):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        clock(days=29)
        assert browser.me["authenticated"] is True
        clock(days=29)
        assert browser.me["authenticated"] is True
        clock(days=31)
        assert browser.me["authenticated"] is False

    def test_ninety_days_at_most(self, discogs, new_browser, clock):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        for _ in range(4):
            clock(days=20)
            assert browser.me["authenticated"] is True
        clock(days=11)
        assert browser.me["authenticated"] is False

    def test_an_expired_session_changes_nothing(self, discogs, new_browser, clock):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        clock(days=91)
        assert browser.post("/api/auth/logout-everywhere").status_code == 401
        assert browser.delete("/api/auth/me").status_code == 401
        assert rows("SELECT COUNT(*) FROM users") == [(1,)]

    def test_old_sessions_are_cleared_at_the_next_sign_in(self, discogs, new_browser, clock):
        new_browser().sign_in(discogs, "digger")
        clock(days=91)
        new_browser().sign_in(discogs, "other")
        assert rows("SELECT COUNT(*) FROM sessions") == [(1,)]

    @pytest.mark.parametrize("value", ["", "x", "a" * 43, "é" * 43, "a" * 5000, "' OR 1=1 --"])
    def test_an_invented_cookie(self, discogs, new_browser, value):
        new_browser().sign_in(discogs, "digger")
        answer = new_browser().get(
            "/api/auth/me", headers={"Cookie": f"{SESSION_COOKIE}={value}".encode()})
        assert answer.json() == {"authenticated": False, "user": None}


class TestCookieNames:
    """Browsers protect the exact name only: no other spelling of it counts."""

    @pytest.mark.parametrize("before", [
        b"\xa0", b"\x85", b"\t", b" ", b"a=b; \xa0", b"a=b;  ", b"a=b;", b"a=b,", b"$", b"\"",
        b"a=", b"__Secure-", b"x",
    ])
    @pytest.mark.parametrize("name", [SESSION_COOKIE, SIGN_IN_COOKIE])
    def test_only_the_exact_name_is_read(self, discogs, new_browser, name, before):
        browser = new_browser()
        address = discogs.approve(browser.start(), "digger")
        if name == SESSION_COOKIE:
            assert browser.follow(address).headers["location"] == f"{SITE}/"
        cookie = f"{name}={browser.cookies[name]}".encode()

        def accepted(header):
            stranger = new_browser()
            if name == SESSION_COOKIE:
                answer = stranger.get("/api/auth/me", headers={"Cookie": header})
                return answer.json()["authenticated"]
            answer = stranger.get(address, headers={"Cookie": header})
            return answer.headers["location"] == f"{SITE}/"

        assert not accepted(before + cookie)
        assert not accepted(cookie.replace(b"=", b" =", 1))
        assert not accepted(cookie.upper())
        assert accepted(b"a=b; " + cookie + b"; c=d")

    def test_two_cookies_with_the_name_count_for_none(self, discogs, new_browser):
        first, second = new_browser(), new_browser()
        first.sign_in(discogs, "digger")
        second.sign_in(discogs, "friend")
        one, two = (f"{SESSION_COOKIE}={b.cookies[SESSION_COOKIE]}" for b in (first, second))
        for header in (f"{one}; {two}", f"{two}; {one}", f"{one}; {one}"):
            answer = new_browser().get("/api/auth/me", headers={"Cookie": header})
            assert answer.json()["authenticated"] is False


class TestAnswersAndLogs:
    def test_no_session_in_an_address_a_body_or_a_log(self, discogs, new_browser, caplog):
        caplog.set_level(logging.DEBUG)
        browser = new_browser()
        seen = []
        original = browser.request

        def record(method, url, **kwargs):
            answer = original(method, url, **kwargs)
            headers = {k: v for k, v in answer.headers.items() if k != "set-cookie"}
            seen.append(f"{answer.request.url} {headers} {answer.text}")
            return answer

        browser.request = record
        browser.sign_in(discogs, "digger")
        session = browser.cookies[SESSION_COOKIE]
        [access] = discogs.access_tokens.items()
        for method, path in [
            ("GET", "/api/auth/me"), ("GET", "/api/auth/config"), ("POST", "/api/auth/logout-everywhere"),
            ("POST", "/api/auth/logout"), ("DELETE", "/api/auth/me"),
        ]:
            browser.request(method, path)

        everything = "\n".join(seen) + caplog.text
        assert len(seen) == 7
        for secret in (session, access[0], access[1]["secret"], discogs_client.DISCOGS_CONSUMER_SECRET):
            assert secret not in everything
        assert "digger" not in caplog.text

    def test_a_session_is_never_read_from_the_address(self, discogs, new_browser):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        params = {"session_token": browser.cookies[SESSION_COOKIE]}
        assert new_browser().get("/api/auth/me", params=params).json()["authenticated"] is False
        assert new_browser().post("/api/auth/logout-everywhere", params=params).status_code == 401

    def test_the_database_file_holds_no_readable_token(self, discogs, new_browser):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        pending = new_browser()
        pending.start()
        secrets = [browser.cookies[SESSION_COOKIE], pending.cookies[SIGN_IN_COOKIE]]
        for token, access in discogs.access_tokens.items():
            secrets += [token, access["secret"]]
        for token, request in discogs.request_tokens.items():
            secrets += [token, request["secret"]]
        assert len(secrets) == 6

        path = user_db._get_user_db_path()
        stored = b"".join(p.read_bytes() for p in path.parent.glob(path.name + "*"))
        assert b"digger" in stored
        for secret in secrets:
            assert secret.encode() not in stored

    def test_answers_about_the_visitor_are_not_kept_by_caches(self, discogs, new_browser):
        browser = new_browser()
        assert browser.sign_in(discogs, "digger").headers["cache-control"] == "no-store"
        for path in ("/api/auth/me", "/api/auth/config"):
            assert browser.get(path).headers["cache-control"] == "no-store", path
        for method, path in (("POST", "/api/auth/logout"), ("DELETE", "/api/auth/me")):
            browser.sign_in(discogs, "digger")
            assert browser.request(method, path).headers["cache-control"] == "no-store", path

    def test_who_is_asked_does_not_come_from_the_address(self, discogs, new_browser):
        digger, friend = new_browser(), new_browser()
        digger.sign_in(discogs, "digger")
        friend.sign_in(discogs, "friend")
        params = {"discogs_username": "friend", "username": "friend", "user_id": 2}
        assert digger.get("/api/auth/me", params=params).json() == digger.me
        assert digger.me["user"]["discogs_username"] == "digger"


class TestLeaving:
    def test_sign_out(self, discogs, new_browser):
        phone, laptop = new_browser(), new_browser()
        phone.sign_in(discogs, "digger")
        laptop.sign_in(discogs, "digger")
        kept = phone.cookies[SESSION_COOKIE]
        answer = phone.post("/api/auth/logout")
        assert answer.json() == {"status": "ok"}
        assert "max-age=0" in set_cookie(answer, SESSION_COOKIE)[1]
        assert phone.me["authenticated"] is False
        phone.cookies.set(SESSION_COOKIE, kept)
        assert phone.me["authenticated"] is False
        assert laptop.me["authenticated"] is True

    def test_sign_out_without_a_session(self, discogs, new_browser):
        assert new_browser().post("/api/auth/logout").json() == {"status": "ok"}

    def test_sign_out_everywhere(self, discogs, new_browser):
        phone, laptop, friend = new_browser(), new_browser(), new_browser()
        phone.sign_in(discogs, "digger")
        laptop.sign_in(discogs, "digger")
        friend.sign_in(discogs, "friend")
        assert phone.post("/api/auth/logout-everywhere").status_code == 200
        assert phone.me["authenticated"] is laptop.me["authenticated"] is False
        assert friend.me["authenticated"] is True
        assert rows("SELECT COUNT(*) FROM users") == [(2,)]

    def test_delete_my_data(self, discogs, new_browser):
        digger, laptop, friend = new_browser(), new_browser(), new_browser()
        digger.sign_in(discogs, "digger")
        laptop.sign_in(discogs, "digger")
        friend.sign_in(discogs, "friend")
        for number, name in rows("SELECT id, discogs_username FROM users"):
            keep_a_record(number, 1 if name == "digger" else 3)

        answer = digger.delete("/api/auth/me")
        assert answer.json() == {"status": "deleted"}
        assert "max-age=0" in set_cookie(answer, SESSION_COOKIE)[1]
        assert digger.me["authenticated"] is laptop.me["authenticated"] is False
        assert rows("SELECT discogs_username FROM users") == [("friend",)]
        assert rows("SELECT COUNT(*) FROM sessions") == [(1,)]
        assert rows("SELECT discogs_release_id FROM user_collection") == [(3,)]

    def test_deleted_data_is_gone_from_the_file(self, discogs, new_browser):
        browser = new_browser()
        browser.sign_in(discogs, "a-very-recognisable-name")
        browser.delete("/api/auth/me")
        path = user_db._get_user_db_path()
        stored = b"".join(p.read_bytes() for p in path.parent.glob(path.name + "*"))
        assert b"a-very-recognisable-name" not in stored

    def test_a_deleted_account_does_not_pass_its_number_on(self, discogs, new_browser):
        first = new_browser()
        first.sign_in(discogs, "digger")
        [(old_id,)] = rows("SELECT id FROM users")
        first.delete("/api/auth/me")
        new_browser().sign_in(discogs, "friend")
        assert rows("SELECT id FROM users") != [(old_id,)]

    def test_leaving_needs_a_session(self, discogs, new_browser):
        assert new_browser().post("/api/auth/logout-everywhere").status_code == 401
        assert new_browser().delete("/api/auth/me").status_code == 401


class TestOwnPagesOnly:
    WRITES = [
        ("POST", "/api/auth/logout"), ("POST", "/api/auth/logout-everywhere"),
        ("DELETE", "/api/auth/me"),
    ]

    @pytest.mark.parametrize("method,path", WRITES)
    @pytest.mark.parametrize("headers", [
        {"Origin": "https://other.example", "Sec-Fetch-Site": "cross-site"},
        {"Origin": "https://sub.world.example", "Sec-Fetch-Site": "same-site"},
        {"Origin": "http://world.example"},
        {"Origin": "null"},
        {"Origin": "http://localhost:5173"},
        {"Origin": SITE, "Sec-Fetch-Site": "cross-site"},
        {},
    ])
    def test_refused_from_anywhere_else(self, discogs, new_browser, method, path, headers):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        assert browser.request(method, path, headers=headers).status_code == 403
        assert browser.me["authenticated"] is True

    @pytest.mark.parametrize("method,path", WRITES)
    def test_no_reading_method_changes_anything(self, discogs, new_browser, method, path):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        if path != "/api/auth/me":
            assert browser.get(path).status_code in (404, 405)
        assert browser.me["authenticated"] is True

    def test_every_changing_route_makes_the_check(self, discogs, new_browser):
        from packages.api.main import app

        writes = [
            (method.upper(), re.sub(r"\{\w+\}", "1", path))
            for path, methods in app.openapi()["paths"].items()
            for method in methods if method not in ("get", "head")
        ]
        assert len(writes) >= len(self.WRITES)
        elsewhere = {"Origin": "https://other.example", "Sec-Fetch-Site": "cross-site"}
        for method, path in writes:
            answer = new_browser().request(method, path, headers=elsewhere)
            assert answer.status_code == 403, f"{method} {path} accepts a call from another site"


class TestSwitchedOff:
    @pytest.fixture(params=["switch", "no key", "bad key", "no application", "no origin"])
    def off(self, request, discogs, monkeypatch):
        if request.param == "switch":
            monkeypatch.setenv("DISCOGS_SIGN_IN", "off")
        elif request.param == "no key":
            monkeypatch.delenv("WORLD_SECRET_KEY")
        elif request.param == "bad key":
            monkeypatch.setenv("WORLD_SECRET_KEY", "short")
        elif request.param == "no origin":
            monkeypatch.delenv("DISCOWORLD_ORIGIN")
        else:
            monkeypatch.setattr(discogs_client, "DISCOGS_CONSUMER_SECRET", "")

    def test_sign_in_is_not_there(self, off, discogs, new_browser):
        browser = new_browser()
        assert browser.get("/api/auth/config").json() == {"discogs": False}
        for path in ("/api/auth/discogs/login", "/api/auth/discogs/callback?oauth_token=a&oauth_verifier=b"):
            assert browser.get(path).status_code == 404, path
        assert browser.me == {"authenticated": False, "user": None}
        assert discogs.requests == []

    def test_a_visitor_can_still_leave(self, discogs, new_browser, monkeypatch):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        monkeypatch.setenv("DISCOGS_SIGN_IN", "off")
        assert browser.me["authenticated"] is True
        assert browser.delete("/api/auth/me").json() == {"status": "deleted"}
        assert rows("SELECT COUNT(*) FROM users") == [(0,)]

    def test_a_new_key_asks_the_visitor_to_connect_again(self, discogs, new_browser, monkeypatch):
        browser = new_browser()
        browser.sign_in(discogs, "digger")
        monkeypatch.setenv("WORLD_SECRET_KEY", Fernet.generate_key().decode())
        with pytest.raises(HTTPException) as refusal:
            kept_access().access()
        assert refusal.value.status_code == 409
        assert browser.me["authenticated"] is True
        browser.sign_in(discogs, "digger")
        assert kept_access().access().token in discogs.access_tokens

    def test_the_token_forms_are_gone(self, discogs, new_browser, monkeypatch):
        monkeypatch.setattr(discogs_client, "DISCOGS_CONSUMER_SECRET", "")
        browser = new_browser()
        assert browser.get("/api/auth/discogs/login").status_code == 404
        assert browser.post("/api/auth/discogs/login/token", params={"token": "x"}).status_code == 404
        assert discogs.requests == []
