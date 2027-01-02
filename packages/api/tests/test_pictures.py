"""The square pictures of the records: what they look like, what is kept, what is refused."""

import io
import os
import time

import httpx
import pytest
from PIL import Image, ImageDraw

from packages.api import pictures

VIDEO = "abcdefghij_"
URL = f"/api/v1/pictures/{VIDEO}.webp"


def still(draw=None, ground=(0, 0, 0), size=(1280, 720)) -> bytes:
    image = Image.new("RGB", size, ground)
    if draw:
        draw(ImageDraw.Draw(image))
    out = io.BytesIO()
    image.save(out, "JPEG", quality=90)
    return out.getvalue()


LABEL = still(lambda pen: pen.ellipse((300, 20, 980, 700), fill=(200, 30, 40)))
SLEEVE = still(lambda pen: pen.rectangle((280, 0, 999, 719), fill=(30, 90, 200)))


def opened(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data)).convert("RGB")


@pytest.fixture
def youtube(monkeypatch, tmp_path):
    """Answers in place of i.ytimg.com; `asked` lists the paths."""
    monkeypatch.setenv("WORLD_PICTURES", str(tmp_path))
    answers, asked = {}, []

    def answer(request):
        assert request.url.host == "i.ytimg.com"
        asked.append(request.url.path)
        _, _, video, name = request.url.path.split("/")
        found = answers.get(video, answers.get(name, 404))  # by video, or for all of them
        if isinstance(found, Exception):
            raise found
        return httpx.Response(found) if isinstance(found, int) else httpx.Response(200, content=found)

    monkeypatch.setattr(pictures, "_client", httpx.Client(transport=httpx.MockTransport(answer)))
    answers["asked"] = asked
    return answers


def test_a_label_lies_on_a_black_record():
    picture = opened(pictures.draw(LABEL)[0])
    assert picture.size == (400, 400)
    red, green, _ = picture.getpixel((200, 200))
    assert red > 150 and green < 80
    assert max(picture.getpixel((200, 25))) < 70  # the record around it
    assert max(picture.getpixel((3, 3))) < 40


@pytest.mark.parametrize("ground", [(0, 0, 0), (255, 255, 255)])
def test_a_sleeve_fills_the_square_without_the_bands_around_it(ground):
    data = still(lambda pen: pen.rectangle((280, 0, 999, 719), fill=(30, 90, 200)), ground)
    picture = opened(pictures.draw(data)[0])
    for at in ((4, 4), (395, 4), (200, 200), (4, 395), (395, 395)):
        assert picture.getpixel(at)[2] > 150


def test_a_plain_still_is_kept_as_it_is():
    assert max(opened(pictures.draw(still())[0]).getpixel((200, 200))) < 10


def test_the_picture_is_asked_for_once(client, youtube):
    youtube["hq720.jpg"] = SLEEVE
    first = client.get(URL)
    assert first.status_code == 200
    assert first.headers["content-type"] == "image/webp"
    assert "max-age=604800" in first.headers["cache-control"]
    assert client.get(URL).content == first.content
    assert youtube["asked"] == [f"/vi/{VIDEO}/hq720.jpg"]


FILM = still(lambda pen: [pen.rectangle((40 * i, 0, 40 * i + 39, 719), fill=(8 * i, 90, 200 - 6 * i)) for i in range(32)])
SECOND, THIRD = "bbbbbbbbbbb", "ccccccccccc"


def test_the_first_video_that_shows_the_record_gives_the_picture(client, youtube):
    youtube["hq720.jpg"] = FILM
    youtube[SECOND] = SLEEVE
    youtube[THIRD] = LABEL
    of_sleeve = client.get(f"/api/v1/pictures/{SECOND}.webp").content
    youtube["asked"].clear()
    chosen = client.get(f"{URL}?or={SECOND},{THIRD}")
    assert chosen.content == of_sleeve
    assert youtube["asked"] == [f"/vi/{VIDEO}/hq720.jpg"]  # the second was kept, the third is not needed
    assert client.get(URL).content != of_sleeve  # alone, a film is still its picture
    assert client.get(f"{URL}?or={SECOND},{THIRD}").content == of_sleeve
    assert len(youtube["asked"]) == 1


def test_only_films_give_the_first_of_them(client, youtube):
    youtube["hq720.jpg"] = 404
    youtube[SECOND] = youtube[THIRD] = FILM
    assert client.get(f"{URL}?or={SECOND},{THIRD}").content == client.get(f"/api/v1/pictures/{SECOND}.webp").content


def test_a_choice_cut_short_is_not_remembered(client, youtube):
    youtube["hq720.jpg"] = FILM
    youtube[SECOND] = httpx.ConnectTimeout("slow")
    assert client.get(f"{URL}?or={SECOND}").status_code == 503
    youtube[SECOND] = SLEEVE
    assert client.get(f"{URL}?or={SECOND}").content == client.get(f"/api/v1/pictures/{SECOND}.webp").content


@pytest.mark.parametrize("others", ["short", f"{SECOND},", f"{SECOND},../../../etc", ",".join([SECOND] * 4)])
def test_only_three_names_of_videos_are_accepted(client, youtube, others):
    assert client.get(URL, params={"or": others}).status_code == 422
    assert youtube["asked"] == []


def test_an_old_video_has_a_smaller_still(client, youtube):
    youtube["hqdefault.jpg"] = still(size=(480, 360), ground=(90, 20, 20))
    assert client.get(URL).status_code == 200
    assert len(youtube["asked"]) == 2


def test_without_a_still_the_answer_is_remembered_for_a_day(client, youtube, tmp_path):
    assert client.get(URL).status_code == 404
    assert client.get(URL).status_code == 404
    assert len(youtube["asked"]) == 2  # the two names, once
    kept = next(tmp_path.glob("*/*.webp"))
    os.utime(kept, (time.time() - 2 * pictures.DAY,) * 2)
    youtube["hq720.jpg"] = SLEEVE
    assert client.get(URL).status_code == 200


def test_an_old_picture_is_asked_for_again_and_swept(client, youtube, tmp_path):
    youtube["hq720.jpg"] = SLEEVE
    client.get(URL)
    kept = next(tmp_path.glob("*/*.webp"))
    os.utime(kept, (time.time() - 31 * pictures.DAY,) * 2)
    client.get(URL)
    assert len(youtube["asked"]) == 2
    os.utime(kept, (time.time() - 31 * pictures.DAY,) * 2)
    pictures._sweep(tmp_path)
    assert not kept.exists()


@pytest.mark.parametrize("answer", [500, 302, httpx.ConnectTimeout("slow")])
def test_youtube_away_is_not_remembered(client, youtube, answer):
    youtube["hq720.jpg"] = answer
    gone = client.get(URL)
    assert gone.status_code == 503
    assert gone.headers["cache-control"] == "no-store"
    youtube["hq720.jpg"] = SLEEVE
    assert client.get(URL).status_code == 200


@pytest.mark.parametrize("content", [b"<html>", b"\xff\xd8\xff" + b"0" * 50, b"0" * (pictures.MAX_BYTES + 1)])
def test_what_is_not_a_picture_is_no_picture(client, youtube, content):
    youtube["hq720.jpg"] = content
    assert client.get(URL).status_code == 404


@pytest.mark.parametrize("video", ["short", "abcdefghij_k", "abcdefghij.", "..%2f..%2fetc", "abcdefghi%00j"])
def test_only_the_name_of_a_video_is_accepted(client, youtube, video):
    assert client.get(f"/api/v1/pictures/{video}.webp").status_code in (404, 422)
    assert youtube["asked"] == []


def test_a_full_disk_still_answers(client, youtube, monkeypatch, tmp_path):
    (tmp_path / "file").write_text("")
    monkeypatch.setenv("WORLD_PICTURES", str(tmp_path / "file"))
    youtube["hq720.jpg"] = SLEEVE
    assert client.get(URL).status_code == 200


def test_a_disk_that_fills_up_keeps_no_half_picture(monkeypatch, tmp_path):
    def full(*_):
        raise OSError("No space left on device")

    monkeypatch.setattr(pictures.os, "replace", full)
    pictures._keep(tmp_path / "ab" / "film.webp", b"picture")
    assert list((tmp_path / "ab").iterdir()) == []
