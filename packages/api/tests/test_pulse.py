"""POST /api/pulse: totals per event and per day, nothing about the visitor."""

import re
import sqlite3
import subprocess
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from itertools import count
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from packages.api import pulse

EVENTS = {"record_open", "listen", "basket_add", "handoff", "handoff_refused", "genre_open"}


@pytest.fixture(autouse=True)
def db(monkeypatch, tmp_path):
    path = tmp_path / "new folder" / "pulse.db"
    monkeypatch.setenv("PULSE_DB", str(path))
    monkeypatch.setattr(pulse, "_calls", {})
    monkeypatch.setattr(pulse, "_waiting", Counter())
    return path


def totals():
    """What is in the database once everything is written."""
    pulse.save()
    return pulse.totals()


def total():
    return sum(n for _, _, n in totals())


def test_counts_per_event(client):
    assert set(pulse.EVENTS) == EVENTS
    for event in [*EVENTS, "listen", "listen"]:
        response = client.post("/api/pulse", json={"event": event})
        assert response.status_code == 204 and response.content == b""
        assert "set-cookie" not in response.headers
    assert {event: n for _, event, n in totals()} == {**dict.fromkeys(EVENTS, 1), "listen": 3}


def test_one_line_per_day(monkeypatch):
    class Clock(pulse.datetime):
        day = 1

        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, cls.day, 23, 59, tzinfo=tz)

    monkeypatch.setattr(pulse, "datetime", Clock)
    pulse.add("listen")
    pulse.add("listen")
    Clock.day = 2
    pulse.add("listen")
    assert totals() == [("2026-12-02", "listen", 1), ("2026-12-01", "listen", 2)]


def test_beacon_without_json_type(client):
    response = client.post("/api/pulse", content='{"event":"listen"}', headers={"content-type": "text/plain"})
    assert response.status_code == 204 and total() == 1


@pytest.mark.parametrize("body", [
    b"", b"listen", b"{}", b"[]", b"null", b'{"event":"other"}', b'{"event":["listen"]}',
    b'{"event":null}', b'{"event":"LISTEN"}', b"\xff\xfe", b"[" * 250,
    b'{"event":"listen","x":"' + b"a" * 1_000_000 + b'"}',
])
def test_wrong_event(client, body):
    assert client.post("/api/pulse", content=body).status_code == 422
    assert total() == 0


def test_other_sites_do_not_count(client):
    for origin in ("cross-site", "same-site", "none"):
        response = client.post(
            "/api/pulse", json={"event": "listen"}, headers={"sec-fetch-site": origin})
        assert response.status_code == 403
    assert total() == 0


def test_limit_per_visitor(client, monkeypatch):
    visitor = {"x-real-ip": "192.0.2.7"}
    monkeypatch.setattr(pulse, "PER_MINUTE", 60)
    monkeypatch.setattr(pulse, "_visitor", lambda request: request.headers["x-real-ip"])
    monkeypatch.setattr(pulse.time, "monotonic", lambda: 6000.0)
    answers = [client.post("/api/pulse", json={"event": "listen"}, headers=visitor).status_code
               for _ in range(pulse.PER_MINUTE + 5)]
    assert answers == [204] * pulse.PER_MINUTE + [429] * 5
    other = {"x-real-ip": "192.0.2.8"}
    assert client.post("/api/pulse", json={"event": "listen"}, headers=other).status_code == 204
    monkeypatch.setattr(pulse.time, "monotonic", lambda: 6060.0)
    assert client.post("/api/pulse", json={"event": "listen"}, headers=visitor).status_code == 204
    assert list(pulse._calls) == ["192.0.2.7"]  # everyone else is forgotten


def test_sixty_people_behind_one_address_all_count(monkeypatch):
    """The first minute of a visit, fourteen events, for sixty people who come together."""
    monkeypatch.setattr(pulse.time, "monotonic", lambda: 6000.0)
    assert not any([pulse._too_many("192.0.2.7") for _ in range(60 * 14)])


@pytest.mark.parametrize("caller, header, expected", [
    (("127.0.0.1", 5000), "192.0.2.7", "192.0.2.7"),
    (("203.0.113.9", 5000), "192.0.2.7", "203.0.113.9"),
    (("198.51.100.1", 0), "192.0.2.7", "192.0.2.7"),
    (("127.0.0.1", 5000), "2001:db8:1:2:3::4", "2001:db8:1:2::/64"),
    (("127.0.0.1", 5000), "", "127.0.0.1"),
    (("127.0.0.1", 5000), "nonsense", "unknown"),
    (None, "", "unknown"),
])
def test_who_is_the_visitor(caller, header, expected):
    class Request:
        client = caller
        headers = {"x-real-ip": header}

    assert pulse._visitor(Request) == expected


@pytest.mark.parametrize("caller, expected", [
    ("172.18.0.3", ["192.0.2.7", "192.0.2.8"]),       # the web container
    ("203.0.113.9", ["203.0.113.9", "203.0.113.9"]),  # anyone else is not believed
])
def test_visitors_behind_the_web_container(monkeypatch, caller, expected):
    """compose.yml: the proxy is another container, not this machine."""
    from packages.api.main import app

    compose = (Path(__file__).resolve().parents[3] / "compose.yml").read_text(encoding="utf-8")
    trusted = re.search(r"FORWARDED_ALLOW_IPS: (\S+)", compose)[1]
    seen, visitor = [], pulse._visitor
    monkeypatch.setattr(pulse, "_visitor", lambda r: seen.append(visitor(r)) or seen[-1])
    client = TestClient(ProxyHeadersMiddleware(app, trusted_hosts=trusted), client=(caller, 51000))
    for address in ("192.0.2.7", "192.0.2.8"):
        client.post("/api/pulse", json={"event": "listen"},
                    headers={"x-real-ip": address, "x-forwarded-for": address})
    assert seen == expected


def test_nothing_about_the_visitor_is_stored(client, db):
    client.post("/api/pulse", json={"event": "listen", "who": "someone@example.org"},
                headers={"x-real-ip": "192.0.2.77", "user-agent": "SomeBrowser/1", "cookie": "a=b"})
    assert total() == 1
    with sqlite3.connect(db) as conn:
        columns = [c[1] for t in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
                   for c in conn.execute(f"PRAGMA table_info({t[0]})")]
    assert columns == ["day", "event", "total"]
    stored = b"".join(p.read_bytes() for p in db.parent.iterdir())
    for secret in (b"192.0.2.77", b"SomeBrowser", b"someone", b"a=b"):
        assert secret not in stored


def test_full_disk_does_not_disturb(client, monkeypatch, tmp_path):
    (tmp_path / "file").write_text("")
    monkeypatch.setenv("PULSE_DB", str(tmp_path / "file" / "pulse.db"))
    assert client.post("/api/pulse", json={"event": "listen"}).status_code == 204
    pulse.save()
    monkeypatch.setenv("PULSE_DB", str(tmp_path / "pulse.db"))
    assert total() == 1  # written once the disk accepts it


def test_busy_database_loses_nothing(client, db):
    pulse.add("listen")
    assert total() == 1
    with sqlite3.connect(db, isolation_level=None) as other:
        other.execute("BEGIN EXCLUSIVE")
        started = time.monotonic()
        answers = [client.post("/api/pulse", json={"event": "listen"}).status_code for _ in range(5)]
        waited = time.monotonic() - started
        other.execute("ROLLBACK")
    assert answers == [204] * 5 and waited < 4
    assert total() == 6


def test_every_accepted_event_is_counted(client, monkeypatch):
    """50 visitors at once: as many events in the database as answers 204."""
    monkeypatch.setattr(pulse, "WRITE_EVERY", 0.01)
    visitor = count()
    monkeypatch.setattr(pulse, "_visitor", lambda request: str(next(visitor)))

    def send(n):
        if n % 50 == 0:
            pulse.save()  # writing while others arrive
        return client.post("/api/pulse", json={"event": pulse.EVENTS[n % 6]}).status_code

    with ThreadPoolExecutor(50) as visitors:
        answers = list(visitors.map(send, range(1000)))
    assert answers.count(204) == 1000 == total()


def test_written_while_running_and_at_the_end(monkeypatch):
    from packages.api.main import app

    monkeypatch.setattr(pulse, "WRITE_EVERY", 0.05)
    with TestClient(app) as client:
        client.post("/api/pulse", json={"event": "listen"})
        deadline = time.monotonic() + 10
        while not pulse.totals():
            assert time.monotonic() < deadline, "nothing was written"
            time.sleep(0.02)
        monkeypatch.setattr(pulse, "WRITE_EVERY", 60)
        time.sleep(0.2)
        client.post("/api/pulse", json={"event": "listen"})
    assert pulse.totals()[0][2] == 2


def test_no_public_reading(client):
    assert client.get("/api/pulse").status_code == 405


def test_command_line(db):
    def run():
        return subprocess.run([sys.executable, "-m", "packages.api.pulse"], capture_output=True,
                              text=True, check=True, cwd=pulse._DEFAULT_DB.parent.parent.parent).stdout

    assert run() == "Nothing counted yet.\n" and not db.exists()
    pulse.add("listen")
    pulse.add("listen")
    pulse.save()
    assert run().split()[1:] == ["listen", "2"]
