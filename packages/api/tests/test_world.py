"""Public contract against a tiny offline export, including two pressings of a master."""
import json

import pytest

from packages.pipeline.world_archive import build


@pytest.fixture
def editions(tmp_path, monkeypatch):
    folder = tmp_path / "rows"
    folder.mkdir()
    lines = []
    for rid, year, style, master in [(1, 1991, "Disco", 10), (2, 2001, "Disco", 10),
                                      (3, 2001, "Techno", 0), (4, 0, "House", 0)]:
        lines.append(f"{rid}\t{master}\t1\t{year}\tUK\tElectronic\t{style}\tVinyl\tLP\tTest\tNight\tLabel\tR{rid}\t"
                     + ("abcdefghijk~30~Title" if rid == 1 else ""))
    (folder / "r00.tsv").write_text("\n".join(lines))
    target = tmp_path / "world.db"
    build(folder, target, sample=4)
    monkeypatch.setenv("WORLD_ARCHIVE", str(target))


def test_api(client, editions):
    def get(path):
        result = client.get("/api/v1/" + path)
        assert result.status_code == 200
        return result.json()

    assert get("map")["genres"]
    assert get("timeline?genre=disco")["years"] == {"1991": 1, "2001": 1}
    assert get("timeline?year_min=2000")["genres"]["disco"] == 1
    assert get("releases?limit=1")["next"] == "2001-3"
    assert get("releases?cursor=2001-3")["items"][0]["id"] == 2
    assert get("releases?genre=disco&year_max=2000")["items"][0]["id"] == 1
    assert get("search?q=night+R2&genre=disco")["items"][0]["id"] == 2
    assert get("search?q=night+R2&genre=techno")["items"] == []
    assert len(get("releases?master=10")["items"]) == 2
    assert get("releases?mode=available")["items"] == []
    assert len(get("releases?mode=listen")["items"]) == 1
    assert get("releases/2")["first_year"] == 1991
    assert get("releases/4")["pressings"] == 1
    assert get("recommendations?release_id=1")["items"] == []
    for path in ["releases?year_min=2002&year_max=2001", "search?cursor=x", "releases?mode=yes"]:
        assert client.get("/api/v1/" + path).status_code == 422
    assert client.get("/api/v1/releases/888").status_code == 404


def test_missing_snapshot(client, tmp_path, monkeypatch):
    monkeypatch.setenv("WORLD_ARCHIVE", str(tmp_path / "absent"))
    assert client.get("/api/v1/timeline").status_code == 503
    assert client.get("/api/v1/map").status_code == 200


@pytest.fixture
def sighted(editions, tmp_path):
    root = tmp_path / "3discogs"
    root.mkdir()
    reviewed = {
        "title": "Night", "diameter": "12", "disc_count": 1,
        "sku": "private", "price": "private", "buyback": True,
        "miniature": {"key": "front", "disc": .95, "label": .35, "spindle": .025, "private": "private"},
        "tracklist": [{"title": "Intro", "position": "A", "duration": "7:19", "audio": "private"}],
        "images": [{"role": "label", "order": 0, "key": "front", "src": "private",
                    "print": {"letter": "A", "titles": ["Intro"], "notes": "private"}}],
    }
    manifest = root / "editions.json"
    manifest.write_text(json.dumps({
        "1": reviewed, "3": {**reviewed, "title": "Wrong pressing"},
        "4": {**reviewed, "images": reviewed["images"] * 2},
    }))
    return manifest


def test_price_free_edition_by_id(client, sighted, monkeypatch):
    from packages.api.routes import world

    def forbidden(*args):
        pytest.fail("No shop reads or outbound calls in the object projection")

    monkeypatch.setattr(world, "offers", forbidden)
    monkeypatch.setattr(world.edition_viewer, "read_scan", forbidden)
    path = "/api/v1/releases/1/viewer"
    response = client.get(path)
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    obj = response.json()
    assert obj["schema"] == "3discogs/v1"
    assert obj["release_id"] == 1
    assert obj["genres"] == [] and obj["styles"] == ["Disco"]
    assert obj["videos"] == [{"id": "abcdefghijk", "title": "Title"}]
    assert obj["tracklist"] == [{"position": "A", "title": "Intro", "duration": "7:19"}]
    assert obj["images"][0]["src"] == path + "/scans/front"
    assert obj["miniature"] == {"key": "front", "disc": .95, "label": .35, "spindle": .025}
    assert "private" not in response.text
    assert not {"master_id", "shop", "sku", "price", "buyback"}.intersection(obj)
    assert client.get("/api/v1/vision").json() == {"items": [obj]}
    for rid in (2, 3, 4):
        other = f"/api/v1/releases/{rid}/viewer"
        assert client.get(other).json()["images"] == []
        assert client.get(other + "/scans/front").status_code == 404
    assert client.get(path + "/scans/unknown").status_code == 404
    assert client.get("/api/v1/releases/0/viewer").status_code == 422
    assert client.get("/api/v1/releases/888/viewer").status_code == 404
    assert client.get("/api/v1/releases/888/viewer/scans/front").status_code == 404


def test_reviewed_video_links_in_both_surfaces_do_not_cross_pressings(client, sighted):
    row = json.loads(sighted.read_text())["1"]
    row["tracklist"].append({"position": "B1", "title": "Coda", "video_id": "untrusted00"})
    clip = {"id": "abcdefghijk", "title": "Title", "track_title": "Intro", "url": "private"}
    row["track_videos"] = {"A": clip}
    sighted.write_text(json.dumps({"1": row, "2": {**row, "track_videos": {
        "B1": dict(clip, id="12345678901", title="Coda alternate", track_title="Coda", suggested=True)}}}))
    left, right = client.get("/api/v1/vision").json()["items"]
    assert left == client.get("/api/v1/releases/1/viewer").json()
    assert right == client.get("/api/v1/releases/2/viewer").json()
    assert left["tracklist"][0]["video_id"] == "abcdefghijk"
    assert left["tracklist"][1] == {"position": "B1", "title": "Coda"}
    assert len(left["videos"]) == 1
    assert "video_id" not in right["tracklist"][0]
    assert right["tracklist"][1] == {"position": "B1", "title": "Coda", "suggested_video_id": "12345678901"}
    assert right["videos"] == [{"id": "12345678901", "title": "Coda alternate"}]
    for denied in ("private", "track_videos", "track_title"):
        assert denied not in json.dumps([left, right])


def test_detail_videos_fill_empty_archive_with_confirmed_clips_only(client, sighted):
    # Native clients treat [] as authoritative even when /viewer has a clip.
    path = "/api/v1/releases/2"
    original = client.get(path).json()
    assert original["videos"] == []
    row = json.loads(sighted.read_text())["1"]
    row["tracklist"].append({"position": "B1", "title": "Coda"})
    clip = {"id": "12345678901", "title": "Test - Intro", "track_title": "Intro"}
    suggestion = {"id": "12345678902", "title": "Test - Coda 1", "track_title": "Coda", "suggested": True}
    row["track_videos"] = {"B1": suggestion, "A": clip}
    sighted.write_text(json.dumps({"1": row, "2": row, "3": {**row, "title": "Another pressing"}}))

    viewer = client.get(path + "/viewer").json()
    assert viewer["tracklist"][0]["video_id"] == clip["id"]
    assert viewer["tracklist"][1]["suggested_video_id"] == suggestion["id"]
    response = client.get(path)
    assert "no-store" in response.headers["cache-control"]
    assert response.json() == {**original, "videos": [{"id": clip["id"], "title": clip["title"]}]}
    assert client.get("/api/v1/releases/1").json()["videos"] == [{"id": "abcdefghijk", "title": "Title"}]
    assert client.get("/api/v1/releases/3").json()["videos"] == []
    assert [r["id"] for r in client.get("/api/v1/releases?mode=listen").json()["items"]] == [1]

    for links in ({"B1": suggestion}, {"A": dict(clip, track_title="Wrong cut")}, {"A": clip, "A1": clip}):
        sighted.write_text(json.dumps({"2": {**row, "track_videos": links}}))
        assert client.get(path).json() == original


def test_unavailable_clips_stay_out_of_actions_on_the_reviewed_pressing(client, sighted):
    row = json.loads(sighted.read_text())["1"]
    def read():
        listing = client.get("/api/v1/releases").json()["items"]
        detail = client.get("/api/v1/releases/1").json()
        viewer = client.get("/api/v1/releases/1/viewer").json()
        assert viewer == client.get("/api/v1/vision").json()["items"][0]
        assert viewer["videos"] == detail["videos"] == next(r["videos"] for r in listing if r["id"] == 1)
        assert "unavailable_videos" not in viewer
        return viewer

    before = read()
    assert before["videos"] == [{"id": "abcdefghijk", "title": "Title"}]
    clip = {"id": "abcdefghijk", "title": "Title", "track_title": "Intro"}
    for link in (clip, dict(clip, id="12345678901")):
        sighted.write_text(json.dumps({"1": {**row, "unavailable_videos": [clip["id"]], "track_videos": {"A": link}}}))
        assert read() == {**before, "videos": []}
    sighted.write_text(json.dumps({"1": {**row, "unavailable_videos": ["bad", clip["id"], 22]}}))
    assert read() == {**before, "videos": []}
    for filters in ("", "&q=night", "&genre=disco", "&genre=disco&year_min=1991&year_max=1991&country=UK"):
        response = client.get("/api/v1/releases?mode=listen" + filters)
        assert response.status_code == 200 and response.json()["items"] == []
    for skipped in (["12345678901"], ["invalid"], None, []):
        sighted.write_text(json.dumps({"1": {**row, "unavailable_videos": skipped}}))
        assert read() == before


def test_unavailable_clips_leave_other_recordings_in_order():
    from packages.api import edition_viewer
    from types import SimpleNamespace
    videos = [{"id": key} for key in ("first", "gone", "last")]
    assert edition_viewer.available_videos(videos, SimpleNamespace(unavailable_videos=["gone"])) == [
        {"id": "first"}, {"id": "last"}]
    assert len(videos) == 3


@pytest.mark.parametrize("legacy, videos", [(True, []), (True, [{"id": "abcdefghijk", "title": "Title"}])])
def test_legacy_videos_preserve_archive_without_accessing_the_pilot(legacy, videos, monkeypatch):
    from packages.api import edition_viewer
    monkeypatch.setattr(edition_viewer, "pilot", lambda: pytest.fail("No index read expected"))
    assert edition_viewer.detail_videos({"legacy": legacy, "videos": videos}) == videos


def test_conflicting_track_links_leave_the_object_intact(client, sighted, caplog):
    from packages.api.edition_viewer import report_unlinked
    report_unlinked.cache_clear()
    row = json.loads(sighted.read_text())["1"]
    row["tracklist"].append({"position": "B1", "title": "Coda"})
    clip = {"id": "abcdefghijk", "title": "Title", "track_title": "Intro"}
    for links in ({"A": dict(clip, id="12345678901")}, {"A": dict(clip, title="Wrong video")},
                  {"A": dict(clip, track_title="Wrong cut")}, {"A": dict(clip, suggested="yes")},
                  {"A": clip, "B1": dict(clip, track_title="Coda")}, {"A": dict(clip, id="not a link")},
                  {"A": clip, "A1": dict(clip, id="12345678901")}):
        sighted.write_text(json.dumps({"1": {**row, "track_videos": links}}))
        viewer = client.get("/api/v1/releases/1/viewer").json()
        assert len(viewer["images"]) == 1 and len(viewer["tracklist"]) == 2
        assert "video_id" not in json.dumps(viewer)
    row["tracklist"].append({"position": "A1", "title": "Ambiguous"})
    sighted.write_text(json.dumps({"1": {**row, "track_videos": {"A": clip}}}))
    assert "video_id" not in client.get("/api/v1/releases/1/viewer").text
    assert caplog.messages.count("Review DiscoVision video links for release 1 at A") == 1
    assert "Invalid DiscoVision video links for release 1" in caplog.messages


def test_vision_taxonomy_follows_the_pressing_without_detail_requests(client, sighted, monkeypatch):
    import sqlite3
    from packages.api.routes import world

    def forbidden(*args):
        pytest.fail("The index must not fetch shop, artwork or detail data")

    monkeypatch.setattr(world, "offers", forbidden)
    monkeypatch.setattr(world, "detail", forbidden)
    monkeypatch.setattr(world.edition_viewer, "read_scan", forbidden)
    with sqlite3.connect(sighted.parent.parent / "world.db") as db:
        db.execute("UPDATE edition SET styles='House|Deep House' WHERE id=1")
        db.execute("UPDATE edition SET format='CD', styles='House', catno='R1' WHERE id=2")
    record = json.loads(sighted.read_text())["1"]
    sighted.write_text(json.dumps({
        "1": {**record, "genres": ["Electronic"], "styles": ["private"]},
        "2": {"title": "Night", "format": "CD", "disc_count": 1, "genres": ["Electronic", "Hip Hop"],
              "images": [{"role": "sleeve_front", "key": "front", "order": 0}],
              "tracklist": [{"title": "Intro", "position": "1"}]},
        "3": {**record, "title": "Other", "genres": ["Rock"]},
    }))
    response = client.get("/api/v1/vision")
    assert "no-store" in response.headers["cache-control"]
    assert "private" not in response.text
    lp, cd = response.json()["items"]
    assert (lp["release_id"], lp["genres"], lp["styles"]) == (1, ["Electronic"], ["House", "Deep House"])
    assert (cd["release_id"], cd["genres"], cd["styles"]) == (2, ["Electronic", "Hip Hop"], ["House"])
    for item in (lp, cd):
        assert item == client.get(f"/api/v1/releases/{item['release_id']}/viewer").json()
    mismatch = client.get("/api/v1/releases/3/viewer").json()
    assert mismatch["genres"] == [] and mismatch["styles"] == ["Techno"]
    with sqlite3.connect(sighted.parent.parent / "world.db") as db:
        db.execute("UPDATE edition SET styles='' WHERE id=4")
    empty = client.get("/api/v1/releases/4/viewer").json()
    assert empty["genres"] == [] and empty["styles"] == []


def test_identical_titles_and_catalogues_cannot_mix_lp_and_cd(client, sighted, monkeypatch):
    import sqlite3
    from fastapi import Response
    from packages.api import edition_viewer

    with sqlite3.connect(sighted.parent.parent / "world.db") as db:
        db.execute("UPDATE edition SET format='CD',catno='R1' WHERE id=2")
    lp = json.loads(sighted.read_text())["1"]
    lp.pop("diameter")
    lp.update(variant="LP", disc_count=2)
    cd = {
        "title": "Night", "format": "CD", "variant": "Limited Edition", "disc_count": 1,
        "images": [{"role": "sleeve_front", "key": "front", "order": 0},
                   {"role": "sleeve_back", "key": "case", "order": 1}],
        "tracklist": [{"title": "Don't", "position": "1", "duration": "1:23", "artist": "Guest"},
                      {"title": "Late", "position": "2"}],
        "package": {"key": "case", "price": "private", "differences": [],
                    "tracklist": [{"position": "1", "title": "DON’T", "url": "private"},
                                  {"position": "2", "title": "Early", "duration": "5:55"},
                                  {"position": "3", "title": "One more"}]},
    }

    async def scan(release, key):
        assert (release, key) == (2, "case")
        return Response(b"case", media_type="image/jpeg")

    monkeypatch.setattr(edition_viewer, "read_scan", scan)
    base = "/api/v1/releases/2/viewer"
    sighted.write_text(json.dumps({"1": lp, "2": cd}))
    left, right = client.get("/api/v1/vision").json()["items"]
    assert left["format"] == "Vinyl" and left["variant"] == "LP" and "diameter" not in left
    assert right == client.get(base).json()
    assert right["format"] == "CD" and right["release_id"] == 2
    assert not {"miniature", "diameter", "large_spindle"}.intersection(right)
    assert right["tracklist"] == cd["tracklist"]
    assert right["package"]["differences"] == ["2", "3"]
    assert right["package"]["tracklist"][1] == {"title": "Early", "position": "2"}
    assert "private" not in json.dumps(right)
    assert client.get(base + "/scans/case").content == b"case"
    assert client.get("/api/v1/releases/1/viewer/scans/case").status_code == 404
    sighted.write_text(json.dumps({"1": cd, "2": lp}))
    assert client.get("/api/v1/vision").json() == {"items": []}
    assert client.get(base).json()["images"] == []
    assert client.get(base + "/scans/case").status_code == 404
    for bad in [{"diameter": "12"}, {"miniature": lp["miniature"]}, {"disc_count": 2},
                {"images": lp["images"]}, {"tracklist": lp["tracklist"]},
                {"images": [{"role": "gallery", "key": "other", "order": 0}], "package": None},
                {"images": cd["images"] + [{"role": "sleeve_back", "key": "other", "order": 2}]},
                {"images": cd["images"] + [{"role": "sleeve_front", "key": "other", "order": 2}]},
                {"package": {**cd["package"], "key": "front"}}, {"format": "File"}]:
        sighted.write_text(json.dumps({"1": lp, "2": {**cd, **bad}}))
        assert client.get("/api/v1/vision").json() == {"items": [left]}


def test_studio_reads_scoped_reviewed_artwork_only(client, sighted, monkeypatch):
    from fastapi import Response
    from packages.api import edition_viewer

    async def scan(release, key):
        assert (release, key) == (1, "front")
        return Response(b"image", media_type="image/jpeg")

    monkeypatch.setattr(edition_viewer, "read_scan", scan)
    origin = "https://yoyaku.io"
    base = "/api/v1/releases/1/viewer"
    cors = "access-control-allow-origin"
    for path in (base, base + "/scans/front"):
        for headers in ({}, {"Origin": origin}, {"Origin": "https://example.test"}):
            res = client.get(path, headers=headers)
            assert res.status_code == 200 and res.headers.get(cors) == origin
            assert "access-control-allow-credentials" not in res.headers
    for path in ("/api/v1/vision", "/api/v1/releases/3/viewer", base + "/scans/unknown"):
        assert cors not in client.get(path, headers={"Origin": origin}).headers


def test_pilot_fails_closed(client, sighted, caplog):
    from packages.api import edition_viewer

    path = "/api/v1/releases/1/viewer"
    failure = client.get(path + "/scans/front")
    assert failure.status_code == 503
    assert "no-store" in failure.headers["cache-control"]
    for value in ("{", "[]", json.dumps({str(i): {} for i in range(26)}), '{"1":null}'):
        sighted.write_text(value)
        assert client.get("/api/v1/vision").json() == {"items": []}
        assert client.get(path).json()["images"] == []
        assert client.get(path).json()["title"] == "Night"
    assert "rejected for release 1" in caplog.text
    before = len(caplog.records)
    # A complete JSON value and too much padding must not parse as valid.
    sighted.write_bytes(b"{}" + b" " * edition_viewer.MAX_INDEX)
    assert client.get(path).json()["images"] == []
    assert client.get(path).json()["images"] == []
    assert len(caplog.records) == before + 1
    assert "index exceeds" in caplog.text
    assert "private" not in caplog.text


def test_pilot_retries_after_a_temporary_read_error(sighted, monkeypatch):
    from pathlib import Path

    from packages.api import edition_viewer

    original = Path.open
    attempts = []

    def interrupted(path, *args, **kwargs):
        if path == sighted:
            attempts.append(path)
            if len(attempts) == 1:
                raise OSError("Temporary read failure")
        return original(path, *args, **kwargs)

    monkeypatch.setattr(Path, "open", interrupted)
    assert edition_viewer.pilot() == {}
    assert 1 in edition_viewer.pilot()
    assert 1 in edition_viewer.pilot()
    assert len(attempts) == 2


def test_scan_turn_and_rate_limit_are_separate_from_search(client, sighted, monkeypatch):
    from fastapi import HTTPException

    from packages.api import edition_viewer, limits

    path = "/api/v1/releases/1/viewer"
    slots = limits.Turns(working=1, waiting=0, each=1)
    monkeypatch.setitem(limits.TURNS, "edition_scans", slots)
    monkeypatch.setitem(limits.LIMITS, "edition_scans", limits.Limit(2, 60))
    monkeypatch.setattr(limits, "_window", limits.SlidingWindow())

    async def stalled(release, key):
        assert (release, key) == (1, "front")
        # The turn must still be held after the DB read, while reading bytes.
        with pytest.raises(HTTPException) as busy:
            with slots.turn("another visitor"):
                pytest.fail("No scan turn held")
        assert busy.value.status_code == 503
        return "read"

    monkeypatch.setattr(edition_viewer, "read_scan", stalled)
    assert client.get(path + "/scans/front").json() == "read"
    assert client.get(path + "/scans/front").json() == "read"
    assert client.get(path + "/scans/front").status_code == 429
    assert client.get(path).status_code == 200
    assert client.get("/api/v1/vision").status_code == 200


def test_local_artwork_transport(client, sighted, monkeypatch):
    import socketserver
    import tempfile
    import threading
    from http.server import BaseHTTPRequestHandler
    from pathlib import Path

    from packages.api import edition_viewer

    calls = []

    class Artwork(BaseHTTPRequestHandler):
        def do_GET(self):
            calls.append(self.path)
            if self.server.wait:
                # With no bytes at all, the overall deadline wins over
                # the individual HTTP transport's 9-second idle timeout.
                self.server.wait.wait(timeout=1)
                return
            self.send_response(self.server.code)
            self.send_header("Content-Length", str(self.server.size))
            self.send_header("Content-Type", self.server.media)
            self.send_header("Location", "https://example.invalid/")
            self.end_headers()
            self.wfile.write(self.server.image)

        def log_message(self, *args):
            pass

    # Keep the socket name below the platform's Unix path limit, even on CI.
    with tempfile.TemporaryDirectory() as short:
        root = Path(short)
        (root / "editions.json").write_bytes(sighted.read_bytes())
        monkeypatch.setattr(edition_viewer, "directory", lambda: root)
        with socketserver.UnixStreamServer(str(root / "scans.sock"), Artwork) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                server.wait = None
                path = "/api/v1/releases/1/viewer/scans/front"
                server.image = b"\xff\xd8\xffimage\xff\xd9"
                server.size = len(server.image)
                server.code, server.media = 200, "image/jpeg"
                response = client.get(path)
                assert calls == ["/1/front"]
                assert response.content == server.image
                assert response.headers["content-type"] == "image/jpeg"
                assert "private" in response.headers["cache-control"]
                for code, media, size in [(302, "image/jpeg", 10), (200, "text/html", 10),
                                          (200, "image/jpeg", 2**22), (200, "image/jpeg", 4)]:
                    server.code, server.media, server.size = code, media, size
                    assert client.get(path).status_code == 503
                server.wait = threading.Event()
                monkeypatch.setattr(edition_viewer, "SCAN_DEADLINE", .1)
                assert client.get(path).status_code == 503
                server.wait.set()
            finally:
                server.shutdown()
                worker.join()


def test_preserve_missing_legacy_edition(client, editions, tmp_path, monkeypatch):
    from packages.pipeline.world_reconcile import merge

    snapshot = tmp_path / "merged.db"
    previous = {"discogs_id": 88, "artist": "Test", "label": "", "catno": "EX88", "country": "",
                "format": "", "year": 1975, "title": "Original", "styles": '["Disco"]', "youtube_url": ""}
    merge(tmp_path / "world.db", snapshot, [previous, dict(previous, discogs_id=1)])
    monkeypatch.setenv("WORLD_ARCHIVE", str(snapshot))
    result = client.get("/api/v1/search?q=EX88").json()["items"][0]
    assert result["legacy"] and result["shop"] is None
    assert client.get("/api/v1/releases/1").json()["year"] == 1991
    assert client.get("/api/v1/timeline?genre=disco").json()["years"]["1975"] == 1


def test_station_uses_only_configured_shop(client, monkeypatch):
    monkeypatch.setenv("SHOP_BASE_URL", "https://practice.example.test")
    assert client.get("/api/v1/radio").json()["endpoint"] == "https://practice.example.test/wp-json/yoyaku/v1/radio/"
    monkeypatch.setenv("SHOP_BASE_URL", "http://insecure.example.test")
    assert client.get("/api/v1/radio").status_code == 503


def test_genre_names_follow_the_extraction_table():
    from packages.api.routes.releases import STYLES
    from packages.pipeline.time_map import styles

    names = {}
    for style, slugs in styles().items():
        if not style.startswith("~"):
            for slug in slugs:
                names.setdefault(slug, []).append(style)
    assert STYLES == names


def test_incomplete_files_cannot_be_published(tmp_path, editions):
    from packages.pipeline.world_reconcile import merge

    destination = tmp_path / "final.db"
    with pytest.raises(ValueError):
        build(tmp_path / "rows", destination)
    assert not destination.exists()
    with pytest.raises(KeyError):
        merge(tmp_path / "world.db", destination, [{}])
    assert not destination.exists()
