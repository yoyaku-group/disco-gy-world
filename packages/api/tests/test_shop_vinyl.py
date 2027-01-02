"""The physical tracklist and its artwork never grant access to media."""

import asyncio
from unittest.mock import AsyncMock

import pytest

from packages.api.shop import vinyl
from packages.api.shop.upstream import ShopUnreachable
from packages.api.shop.vinyl import Vinyl, project
from packages.api.tests.test_shop_api import server, start  # noqa: F401


def test_silent_exact_edition():
    label = "https://yoyaku.io/wp-content/uploads/2026/12/label.jpg"
    sleeve = label.replace("label", "sleeve")
    data = {"sku": "ZZT001", "assets": {
        "cover_front": sleeve, "label_a": sleeve, "label_b": label,
        "label_c": "https://example.org/c.png", "label_d": "javascript:alert(1)",
        "label_e": label.replace("2026/12", "../.."),
        "label_f": label.replace("2026/12", "%2e%2E"),
        "label_g": label.replace(".io", ".ıo"),
    }, "tracklist": [
        {"position": "01", "viewer_position": "B1", "edition_track_id": 12,
         "title": "– Closing", "stream_url": "private", "token": "private"},
        None, {"position": "Not a groove"}, {"position": "C1", "viewer_position": "01", "title": "Last"},
    ]}
    with pytest.raises(ShopUnreachable):
        project("ZZT002", data)
    assert project("ZZT001", data) == {
        "sku": "ZZT001", "assets": {"label_b": label},
        "tracklist": [{"position": "B1", "edition_track_id": "12", "title": "Closing"},
                      {"position": "C1", "title": "Last"}],
    }


def test_repeated_label_scans_do_not_invent_additional_discs():
    label = "https://yoyaku.io/wp-content/uploads/2026/12/viewer-label.png"
    assets = {"label_" + side: label for side in "abcdef"}
    data = {"sku": "SAH010", "disc_count": 1, "assets": assets}
    assert sorted(project("SAH010", data)["assets"]) == ["label_a", "label_b"]
    assert project("SAH010", data)["disc_count"] == 1
    assert sorted(project("SAH010", {"sku": "SAH010", "assets": assets})["assets"]) == ["label_a", "label_b"]
    data["tracklist"] = [{"position": "F1"}]
    assert project("SAH010", data)["disc_count"] == 3
    data["disc_count"] = "3"
    assert project("SAH010", data)["assets"] == assets


UPLOADS = "https://yoyaku.io/wp-content/uploads/"
PAPER = {"sleeve_colour": "black", "holes_mode": "two", "holes_spec": None, "source": "default"}


@pytest.mark.parametrize("key", ["viewer_state", "render_mode"])
def test_a_flat_record_is_its_photo_and_nothing_else(key):
    """A supplier's mock-up. An older drawing of the shop can still hold faces beside the photo."""
    photo, sleeve, label = (UPLOADS + name for name in ("mockup.png", "sleeve.jpg", "label.png"))
    data = {"sku": "DESET05", key: "still_image", "cover_type": "still_image", "disc_count": 1,
            "assets": {"still": photo, "cover_front": sleeve, "label_a": label, "label_b": label},
            "display_sleeve": PAPER, "cropped": True}
    flat = {"sku": "DESET05", key: "still_image", "cover_type": "still_image", "disc_count": 1,
            "assets": {"still": photo}, "tracklist": []}
    assert project("DESET05", data) == flat
    data["assets"]["still"] = "https://example.org/mockup.png"
    assert project("DESET05", data) == {**flat, "assets": {}}


def test_the_front_goes_along_only_to_replace_the_picture_of_the_catalogue():
    cut = UPLOADS + "artwork-crops/776271/172203_10286BE9-0a1b2c3d4e5f-1280.jpg"
    data = {"sku": "NG153", "assets": {"cover_front": cut, "cover_back": cut, "label_a": cut}}
    assert project("NG153", data)["assets"] == {}
    for correction in ({"cropped": True}, {"viewer_reason": "reviewed_artwork"}):
        assert project("NG153", {**data, **correction})["assets"] == {"cover_front": cut}
    data["assets"] = {"cover_front": "https://example.org/cut.jpg"}
    assert project("NG153", {**data, "cropped": True})["assets"] == {}


def test_a_bare_record_keeps_the_paper_sleeve_of_the_shop():
    data = {"sku": "RHM025", "cover_type": "label_only", "render_mode": "disc_only", "disc_format": "12",
            "assets": {"label_a": UPLOADS + "label.png"}, "display_sleeve": PAPER}
    answer = project("RHM025", data)
    assert answer["display_sleeve"] == {"sleeve_colour": "black", "holes_mode": "two"}
    assert (answer["cover_type"], answer["disc_format"]) == ("label_only", "12")
    hole = {"shape": "circle", "cx": 0.5, "cy": 0.45, "d": 0.3}
    data["display_sleeve"] = {**PAPER, "holes_spec": hole}
    assert project("RHM025", data)["display_sleeve"]["holes_spec"] == hole
    for unknown in ("black", {**PAPER, "sleeve_colour": "pink"}, {**PAPER, "holes_mode": "three"},
                    {**PAPER, "holes_spec": {**hole, "d": 30}}):
        assert "display_sleeve" not in project("RHM025", {**data, "display_sleeve": unknown})
    assert "display_sleeve" not in project("RHM025", {**data, "assets": {}})


def test_the_words_of_the_shop_reach_the_page(start, monkeypatch):
    answer = project("ZZT001", {
        "sku": "ZZT001", "viewer_state": "ready_3d", "render_mode": "disc_only", "cover_type": "label_only",
        "disc_format": "7", "assets": {"label_a": UPLOADS + "label.png"}, "display_sleeve": PAPER})
    client = start()
    monkeypatch.setattr(Vinyl, "of", AsyncMock(return_value=answer))
    assert client.get("/api/shop/vinyl/ZZT001").json() == answer


def test_one_low_priority_question_per_pressing():
    async def run():
        http = AsyncMock()
        http.get_json.return_value = {"sku": "9/Z"}
        service = Vinyl(http)
        await asyncio.gather(service.of("9/Z"), service.of("9/Z"))
        assert (await service.of("9/Z"))["tracklist"] == []
        http.get_json.assert_awaited_once_with(
            "/wp-json/yoyaku/v1/app/product/9%2FZ/viewer", {"sound": "0"}, 3, 128_000)
    asyncio.run(run())


def test_only_shop_skus_and_graceful_failure(start):
    client = start()
    assert client.get("/api/shop/vinyl/UNKNOWN").status_code == 404
    response = client.get("/api/shop/vinyl/ZZT001")
    assert response.status_code == 200
    assert response.json() == {"sku": "ZZT001", "assets": {}, "tracklist": []}


@pytest.mark.parametrize("failure", [
    TimeoutError(), ShopUnreachable(), {"sku": "OTHER"},
    {"sku": "ZZT001", "assets": "bad"}, {"sku": "ZZT001", "tracklist": {}},
])
def test_upstream_errors_are_not_cached_as_empty_editions(failure):
    async def run():
        http = AsyncMock()
        http.get_json.side_effect = [failure, {"sku": "ZZT001", "tracklist": [{"position": "A1"}]}]
        service = Vinyl(http)
        with pytest.raises(ShopUnreachable):
            await service.of("ZZT001")
        assert (await service.of("ZZT001"))["tracklist"][0]["position"] == "A1"
        assert http.get_json.await_count == 2
    asyncio.run(run())


def test_an_answer_that_has_had_its_day_stands_in_when_the_shop_fails_or_is_busy(monkeypatch):
    async def run():
        flat, later = {"sku": "ZZT001", "render_mode": "still_image"}, vinyl.time.monotonic() + 1801
        http = AsyncMock()
        http.get_json.return_value = flat
        service = Vinyl(http)
        known = await service.of("ZZT001")
        monkeypatch.setattr(vinyl.time, "monotonic", lambda: later)
        http.get_json.side_effect = ShopUnreachable("HTTP 502")
        assert await asyncio.gather(service.of("ZZT001"), service.of("ZZT001")) == [known, known]
        service.pending = dict.fromkeys("abc")
        assert await service.of("ZZT001") == known
        with pytest.raises(ShopUnreachable):
            await service.of("ZZT002")
        service.pending = {}
        http.get_json.side_effect = [{"sku": "ZZT001", "render_mode": "sleeve_and_disc"}]
        assert (await service.of("ZZT001"))["render_mode"] == "sleeve_and_disc"
        assert http.get_json.await_count == 3
    asyncio.run(run())
