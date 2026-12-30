"""Public contract against a tiny offline export, including two pressings of a master."""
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
