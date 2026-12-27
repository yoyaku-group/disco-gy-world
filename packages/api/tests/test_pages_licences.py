"""The page of the licences and the text file for programs."""

import pytest
from fastapi.testclient import TestClient

from packages.api.main import app
from packages.api.pages import routes as pages

LICENSES = "third-party-licenses.txt"


@pytest.fixture
def client(tmp_path, monkeypatch):
    """The API with the built list read from a small file of its own."""
    built = tmp_path / "dist"
    built.mkdir()
    text = "## react - 19.2.4 (MIT)\n\nCopyright (c) Facebook\n© React\n\n## world-atlas\n\n© Natural Earth\n"
    (built / LICENSES).write_text(text, encoding="utf-8")
    monkeypatch.setattr(pages, "DIST", built)
    monkeypatch.setattr(pages, "WEB", tmp_path)
    with TestClient(app) as c:
        yield c


def test_the_page_is_plain_html_with_the_list_and_the_way_back(client):
    response = client.get("/third-party-licenses")
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/html; charset=utf-8"
    page = response.text
    assert '<html lang="en">' in page
    assert "Third-party licences" in page
    assert "react - 19.2.4" in page and "© React" in page and "© Natural Earth" in page
    assert 'href="/"' in page and "The map" in page
    assert 'href="/third-party-licenses.txt"' in page
    assert 'href="/credits"' in page
    assert "Legal" in page and "Privacy" in page and "YouTube choice" in page


def test_the_french_frame(client):
    response = client.get("/fr/third-party-licenses")
    assert response.status_code == 200
    page = response.text
    assert '<html lang="fr">' in page
    assert 'aria-label="Fil d’Ariane"' in page
    assert "Licences des composants tiers" in page and "La carte" in page and "Mentions légales" in page
    assert "Third-party licences" not in page and "The map" not in page


def test_the_text_file_keeps_its_letters(client):
    response = client.get("/third-party-licenses.txt")
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    assert "© React" in response.text and "## react - 19.2.4" in response.text


def test_capitals_and_final_slash_lead_to_the_page(client):
    for path in ("/Third-Party-Licenses", "/third-party-licenses/"):
        response = client.get(path, follow_redirects=False)
        assert response.status_code == 301
        assert response.headers["location"] == "/third-party-licenses"


def test_without_the_build_the_page_says_why_and_the_text_file_too(tmp_path, monkeypatch):
    monkeypatch.setattr(pages, "DIST", tmp_path / "missing")
    monkeypatch.setattr(pages, "WEB", tmp_path)
    with TestClient(app) as c:
        page = c.get("/third-party-licenses")
        assert page.status_code == 200
        assert "written when the site is built" in page.text
        assert 'href="/"' in page.text
        text = c.get("/third-party-licenses.txt")
        assert text.status_code == 503
        assert text.headers["content-type"] == "text/plain; charset=utf-8"
        assert "not built here" in text.text
