"""What the questions about an artist or a label read of the release table."""

import sqlite3
import time
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

from packages.api import db, main
from packages.api.routes import search

ROUTES = ("/api/artists/{}/releases", "/api/artists/{}/timeline",
          "/api/labels/{}/releases", "/api/labels/{}/genres")


@pytest.fixture()
def steps(monkeypatch):
    """Every step of SQLite for the questions of these routes, as it explains them."""
    found, real = [], db.get_db

    @contextmanager
    def watched():
        with real() as conn:
            asked = []
            conn.set_trace_callback(asked.append)
            yield conn
            conn.set_trace_callback(None)
            for sql in asked:
                found.extend(row[3] for row in conn.execute(f"EXPLAIN QUERY PLAN {sql}"))

    monkeypatch.setattr(db, "get_db", watched)
    return found


def reads_every_release(step: str) -> bool:
    """Row by row, in the order of the table or of the years. The index of the names is short."""
    return step == "SCAN releases" or "idx_releases_year" in step


@pytest.mark.parametrize("path", ROUTES)
@pytest.mark.parametrize("name", ["Nobody At All", "est Art", "est Lab"])
def test_a_name_the_table_does_not_hold_does_not_read_it_whole(client, steps, path, name):
    assert client.get(path.format(name)).status_code == 200
    assert steps and not [step for step in steps if reads_every_release(step)]


@pytest.mark.parametrize("path", ROUTES[:2])
def test_a_part_of_many_names_is_met_soon_by_year(client, steps, monkeypatch, path):
    monkeypatch.setattr(db, "OFTEN", 12)
    assert client.get(path.format("test artist")).status_code == 200
    assert [step for step in steps if "idx_releases_year" in step]


@pytest.mark.parametrize("path", ROUTES)
@pytest.mark.parametrize("name", ["test", "ARTIST 1", "label 2", "%", "Nobody"])
def test_both_ways_give_the_same_answer(client, monkeypatch, path, name):
    rare = client.get(path.format(name.replace("%", "%25"))).json()
    monkeypatch.setattr(db, "OFTEN", 1)
    assert client.get(path.format(name.replace("%", "%25"))).json() == rare


def test_a_part_of_a_name_whatever_its_case(client):
    found = client.get("/api/artists/ARTIST 1/releases").json()
    assert found["total"] == 3
    assert [row["artist"] for row in found["releases"]] == ["Test Artist 11", "Test Artist 10", "Test Artist 1"]


def test_the_names_are_copied_before_anybody_searches(monkeypatch):
    monkeypatch.setattr(search, "_names", None)
    with TestClient(main.app):
        deadline = time.monotonic() + 30
        while search._names is None:
            assert time.monotonic() < deadline, "the first visitor would wait for them"
            time.sleep(0.01)


def test_the_api_starts_even_if_the_names_cannot_be_copied(monkeypatch, caplog):
    def broken():
        raise sqlite3.OperationalError("disk I/O error")

    monkeypatch.setattr(main, "_names_db", broken)
    with TestClient(main.app) as client:
        assert client.get("/api/health").status_code == 200
    assert "names not copied yet (OperationalError)" in caplog.text
