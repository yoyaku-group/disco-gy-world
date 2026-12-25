"""The YouTube search library still works with the installed httpx."""

import httpx

from packages.api import youtube_matcher


def test_search_reaches_youtube_and_reads_the_answer(monkeypatch):
    video = {
        "videoRenderer": {
            "videoId": "abc123",
            "title": {"runs": [{"text": "The Persuader - Stockholm"}]},
            "ownerText": {"runs": [{
                "text": "Svek",
                "navigationEndpoint": {"browseEndpoint": {"browseId": "UC1"}},
            }]},
        }
    }
    contents = [{"itemSectionRenderer": {"contents": [video]}}]
    answer = {
        "contents": {
            "twoColumnSearchResultsRenderer": {
                "primaryContents": {"sectionListRenderer": {"contents": contents}}
            }
        }
    }
    hosts = []

    def fake(self, request):
        hosts.append(request.url.host)
        return httpx.Response(200, json=answer)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", fake)

    results = youtube_matcher.search_youtube("The Persuader Stockholm")

    assert hosts == ["www.youtube.com"]
    assert [(r["video_id"], r["title"]) for r in results] == [
        ("abc123", "The Persuader - Stockholm")
    ]
