"""The physical tracklist and its artwork never grant access to media."""

import asyncio
from unittest.mock import AsyncMock

import pytest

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
