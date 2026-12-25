"""collection_crawler.py with a Discogs that answers from memory."""
import httpx

import collection_crawler


def test_public_collections_are_stored_and_private_ones_are_empty(tmp_path, monkeypatch):
    asked = []

    def answer(_transport, request):
        asked.append(request)
        if "/users/private/" in request.url.path:
            return httpx.Response(403)
        return httpx.Response(200, json={
            "releases": [{"id": 1}, {"id": 9, "basic_information": {"id": 2}}],
            "pagination": {"pages": 1, "items": 2},
        })

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", answer)
    monkeypatch.setenv("DISCOGS_TOKEN", "token-of-the-test")
    conn = collection_crawler.init_cf_db(tmp_path / "cf.db")

    assert collection_crawler.crawl_user(conn, "digger") == 2
    assert collection_crawler.crawl_user(conn, "private") == 0
    assert [r[0] for r in conn.execute("SELECT release_id FROM public_collections ORDER BY 1")] == [1, 2]

    assert [r.url.path for r in asked] == [
        f"/users/{name}/collection/folders/0/releases" for name in ("digger", "private")]
    assert asked[0].url.params["per_page"] == "100"
    # The crawler prints failed addresses: the token travels in a header.
    assert asked[0].headers["authorization"] == "Discogs token=token-of-the-test"
    assert "token" not in str(asked[0].url)


def test_calls_stay_under_the_limit(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(collection_crawler.time, "time", lambda: now[0])
    monkeypatch.setattr(collection_crawler.time, "sleep", lambda seconds: now.__setitem__(0, now[0] + seconds))
    limiter = collection_crawler.RateLimiter(max_requests=3, window_seconds=60.0)
    started = []
    for _ in range(7):
        limiter.wait()
        started.append(now[0])
    assert started[:3] == [1000.0] * 3
    assert all(later - earlier >= 60 for earlier, later in zip(started, started[3:]))
