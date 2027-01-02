"""The plain pages: genres, records, legal texts, sitemap, and the head of the home page."""

import json
import re
import struct
import time
import xml.etree.ElementTree as ET
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

import pytest
from fastapi.testclient import TestClient

from packages.api import map_data
from packages.api.main import app
from packages.api.map_data import read_map
from packages.api.pages import routes as pages
from packages.api.pages.routes import PER_PAGE, PREVIEWS, preview_file
from packages.api.pages.words import PHONE
from packages.api.shop import routes as shop_routes
from packages.api.shop.styles import genres_of
from packages.api.tests import small_map
from packages.api.tests.test_shop_api import fake, server, start  # noqa: F401 (fixtures)

SITE = "https://disco.gy"
WEB = Path(__file__).resolve().parent.parent.parent / "web"
TEXTS = Path(pages.__file__).resolve().parent / "texts"
WORLD = read_map(WEB / "public" / "data")
GENRES = WORLD.genres
# Where the map puts the Deep House of the pretend shop: records 1001, 1019 and 1027.
DEEP = genres_of(["Deep House"])[0]
HOUSE = f"/genre/{DEEP}"
VOID = {"meta", "link", "img", "br", "input", "hr"}
NASTY = "</script><script>alert(1)</script>\"' onerror=\"x\"><b>&amp;$name"


@pytest.fixture
def client():
    """The API alone, without a shop. One per test: `start` replaces the shop."""
    with TestClient(app) as c:
        yield c


@pytest.fixture
def use_map(tmp_path):
    """Give the pages another map, for the length of a test."""
    yield lambda files: pages.init_pages(read_map(small_map.write(files, tmp_path)))
    pages.init_pages(WORLD)


class Page(HTMLParser):
    """What a search engine or a link preview keeps of a page. Fails on a tag left open."""

    def __init__(self, text: str):
        super().__init__()
        self.meta, self.links, self.hrefs, self.images = {}, {}, [], []
        self.loaded = []  # all that a browser fetches to show the page
        self.main, self.main_links = "", []
        self.lang, self.alternates, self.tongues = None, {}, {}
        self.tags, self.title, self.data, self.text = set(), "", [], ""
        self._open = []
        self.feed(text)
        self.close()
        assert self._open == []
        self.text = " ".join(self.text.split())

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        assert not [name for name in a if name.startswith("on")]
        self.tags.add(tag)
        if tag not in VOID:
            self._open.append((tag, a))
        if tag == "meta" and "content" in a:
            key = a.get("name") or a.get("property")
            assert key not in self.meta, f"{key} is there twice"
            self.meta[key] = a["content"]
        if tag == "html":
            self.lang = a["lang"]
        if tag == "link" and a["rel"] == "alternate":  # an address, not a file to fetch
            self.alternates[a["hreflang"]] = a["href"]
        elif tag == "link":
            self.links[a["rel"]] = a["href"]
            self.loaded += [a["href"]] if a["rel"] != "canonical" else []
        if tag == "a":
            self.hrefs.append(a["href"])
            if "hreflang" in a:
                self.tongues[a["href"]] = (a["hreflang"], a.get("lang"))
            if ("main", {}) in self._open:
                self.main_links.append(a["href"])
        if tag == "img":
            self.images.append(a["src"])
            self.loaded.append(a["src"])

    def handle_endtag(self, tag):
        assert self._open.pop()[0] == tag

    def handle_data(self, data):
        tag, attrs = self._open[-1] if self._open else ("", {})
        if tag == "script":
            assert attrs == {"type": "application/ld+json"}
            self.data.append(json.loads(data))
        elif tag == "title":
            self.title += data
        elif tag == "style":
            self.loaded += re.findall(r"url\((.*?)\)", data)
        else:
            self.text += data + " "
            if ("main", {}) in self._open:
                self.main += data


def get(client, path, status=200):
    response = client.get(path)
    assert response.status_code == status
    assert response.headers["content-type"] == "text/html; charset=utf-8"
    page = Page(response.text)
    page.headers = response.headers
    return page


def address(slug):
    return f"/genre/{quote(slug, safe='')}"


def check_sharing(page, path):
    """The tags a link preview needs, with full addresses."""
    assert page.meta["og:url"] == SITE + path
    assert page.meta["og:title"] and page.meta["og:title"] in page.title
    assert 0 < len(page.meta["description"]) <= 155
    assert page.meta["og:description"] == page.meta["description"]
    assert page.meta["og:image"].startswith(("https://", "http://127.0.0.1"))
    assert page.meta["twitter:image"] == page.meta["og:image"]
    assert page.meta["og:site_name"] == "Disco World"


def wait_until(client, condition):
    """Wait for a state of /api/shop/status that time brings."""
    deadline = time.monotonic() + 30
    while not condition(status := client.get("/api/shop/status").json()):
        assert time.monotonic() < deadline, status
        time.sleep(0.05)


SHORT_MEMORY = {"SHOP_READ_EVERY": "1", "SHOP_STALE_AFTER": "2"}


def letters(name):
    return "".join(c for c in name.casefold() if c.isalnum())


class TestGenre:
    def test_every_genre_has_its_own_page(self, client):
        titles = set()
        for slug, genre in GENRES.items():
            page = get(client, address(slug))
            titles.add(page.title)
            also = [name for name in genre.also if letters(name) != letters(genre.name)]
            chosen = [r[field] for r in WORLD.records[slug] for field in ("artist", "title", "label", "why")]
            notes = [stop.note for stop in WORLD.stops.get(slug, [])]
            for fact in (genre.name, genre.family, genre.period, genre.birthplace, *also, genre.text, *chosen, *notes):
                assert " ".join(fact.split()) in page.text
            # "deephouse" is Deep House as the search reads it, not another name.
            assert ("Related names" in page.text) == bool(also)
            assert {address(g.slug) for g, _ in WORLD.near[slug]} <= set(page.hrefs)
            assert {h for h in page.hrefs if h.startswith("/genre/")} <= {address(g) for g in GENRES}
            assert f"/?genre={quote(slug, safe='')}" in page.hrefs
            assert page.links["canonical"] == SITE + address(slug) and "robots" not in page.meta
            check_sharing(page, address(slug))
        assert len(titles) == len(GENRES)

    def test_a_small_map(self, client, use_map):
        use_map(small_map.version_2())
        page = get(client, "/genre/harbourhouse")
        assert "Harbour House Family House Period mid 1980s " in page.text
        assert "Neighbours on the map Tin Techno" in page.text and "/genre/tintechno" in page.hrefs
        page = get(client, "/genre/tintechno")
        assert "Related names" not in page.text and "Born in" not in page.text
        assert {"/genre/harbourhouse", "/genre/kettle%252f%26dub"} <= set(page.hrefs)
        page = get(client, "/genres")
        assert re.search("House .*Harbour House mid 1980s Techno .*Tin Techno early 1990s Kettle/Dub late", page.text)
        assert [h for h in page.hrefs if h.startswith("/genre/")] == [
            "/genre/harbourhouse", "/genre/tintechno", "/genre/kettle%252f%26dub"]
        sitemap = client.get("/sitemap.xml").text
        assert sitemap.count("<loc>") == 14 and "<lastmod>2026-03-15</lastmod>" in sitemap

    def test_what_version_2_adds(self, client, use_map):
        use_map(small_map.version_2())
        page = get(client, "/genre/harbourhouse")
        assert ("Period mid 1980s Born in Port Lune Related names Dock House, D/H Open the map here Through the years "
                "Slow drums by the water. Later a little faster.") in page.text
        assert page.meta["description"] == "Slow drums by the water. Later a little faster."
        assert "Neighbours on the map Tin Techno Harder, without the voice Kettle/Dub" in page.text
        # The same link seen from the newer genre.
        assert ("Neighbours on the map Kettle/Dub Slower & warmer "
                "Harbour House Led to Tin Techno: Harder, without the voice") in get(client, "/genre/tintechno").text
        assert "Techno Machines first. Tin Techno" in get(client, "/genres").text

    def test_records_to_know(self, client, use_map):
        """What to start with, for people who came for the genre: with or without a purchase."""
        files = small_map.version_2()
        files["genres.json"]["genres"]["tintechno"]["records"] = [
            small_map.RECORD, {**small_map.RECORD, "title": "Undated", "year": None}]
        use_map(files)
        page = get(client, "/genre/tintechno")
        assert re.search(r"Records to know [^:]+: [^:]+\. The Shed: Rivet & Bolt Tin Can, 1991 Hammers in four parts "
                         "The Shed: Undated Tin Can Hammers in four parts Neighbours on the map", page.text)
        assert page.title == "Tin Techno: what it is and records to know | Disco World"
        page = get(client, "/genre/harbourhouse")
        assert "Records to know" not in page.text
        assert page.title == "Harbour House on the map of electronic music | Disco World"

    def test_a_walk_goes_on_from_page_to_page(self, client, use_map):
        files = small_map.version_2()
        files["genres.json"]["walks"] = [small_map.WALK]
        use_map(files)
        walk = "of 3 on the walk “From Harbour to Shed”"
        for path, said in (
            ("/genre/harbourhouse", f"Stop 1 {walk} Boats first. Next Tin Techno Neighbours"),
            ("/genre/tintechno", f"Stop 2 {walk} Then the shed. Previous Harbour House Next Kettle/Dub Neighbours"),
            ("/genre/kettle%252f%26dub", f"Stop 3 {walk} Tea at the end. Previous Tin Techno Neighbours"),
        ):
            assert said in get(client, path).text

    def test_the_description_ends_with_a_sentence(self, client, use_map):
        first = "Slow drums by the water, again and again until the last lamp of the harbour goes out and the boats sleep."
        use_map(small_map.version_2(text=f"{first} Then a second sentence, too long to stand beside the first one."))
        assert get(client, "/genre/tintechno").meta["description"] == first
        # "St." ends no sentence.
        use_map(small_map.version_2(text=f"{first} It was heard first in the docks of St. Aubin, then further up the river."))
        assert get(client, "/genre/tintechno").meta["description"] == first
        # A first sentence that says little: the text goes on, cut between two words.
        use_map(small_map.version_2(text="Slow drums. " + "Again and again until the last lamp goes out, " * 9))
        description = get(client, "/genre/tintechno").meta["description"]
        assert description.startswith("Slow drums. Again") and description.endswith("…") and len(description) > 140

    def test_without_text_the_description_gives_the_facts(self, client, use_map):
        use_map(small_map.version_2(text="", period=""))
        page = get(client, "/genre/tintechno")
        assert page.meta["description"] == (
            "Tin Techno on the map of electronic music. Neighbours: Kettle/Dub, Harbour House.")
        assert "Period" not in page.text

    def test_address_decoded_on_the_way(self, client, use_map):
        use_map(small_map.version_2())
        for path in ("/genre/kettle%252f%26dub", "/genre/kettle%2f&dub"):
            assert get(client, path).links["canonical"] == SITE + "/genre/kettle%252f%26dub"

    def test_without_text(self, client, use_map):
        use_map(small_map.version_2(text=""))
        description = get(client, "/genre/tintechno").meta["description"]
        assert description.startswith("Tin Techno on the map of electronic music. Period: early 1990s. Neighbours: ")

    def test_records_on_sale(self, start):
        page = get(start(), HOUSE)
        assert "Records in stock (" in page.text
        assert "First Light Nora Plume Quiet Harbour €10.00 See it on yoyaku.io Voir sur yoyaku.io" in page.text
        # The price line stands once, under the title of the list, above the first price.
        line = ("French VAT included. Delivery from €4.50 in France "
                "TVA française comprise. Livraison à partir de 4,50 € en France")
        assert page.text.count("French VAT included") == 1 and page.text.index(line) < page.text.index("€10.00")
        assert any(h.endswith("/release/1001/") for h in page.hrefs)
        assert any(i.endswith("/cover/1001.svg") for i in page.images)

    def test_only_what_can_be_bought_counts_as_in_stock(self, start, fake):
        fake.records[1001].update(state="preorder")
        fake.records[1019].update(state="unavailable", title="Held Copy")
        page = get(start(), HOUSE)
        before, _, after = page.text.partition("To reserve or coming soon")
        assert "First Light" not in before
        assert "First Light Nora Plume Quiet Harbour Pre-order on yoyaku.io" in after
        assert "€10.00" not in page.text and "Held Copy" not in page.text

    @pytest.mark.parametrize("own, shops", [("off", "on"), ("preview", "on"), ("on", "off"),
                                            ("on", "preview")])
    def test_no_sale_no_record(self, start, fake, own, shops):
        fake.control({"mode": shops})
        client = start(SHOP_MODE=own)
        for path in (HOUSE, "/genres"):
            page = get(client, path)
            assert "€" not in page.text and "tock" not in page.text
            said = page.text.split("Disco World is made")[0]
            for chosen in WORLD.records[DEEP]:  # to know, not to buy
                said = said.replace(chosen["why"], "")
            assert "First Light" not in said and " record " not in said
            assert not [h for h in page.hrefs if h.startswith("/record/")]

    @pytest.mark.parametrize("own", ["off", "preview", "on"])
    def test_way_to_the_same_genre_at_the_shop(self, start, own):
        page = get(start(SHOP_MODE=own), HOUSE)
        assert "https://yoyaku.io/style/deep-house/" in page.hrefs
        assert "Records at YOYAKU Disques chez YOYAKU" in page.text

    def test_no_way_to_an_empty_shelf(self, start, fake):
        for record in fake.records.values():
            if "Deep House" in record["styles"]:
                record.update(state="soon")
        page = get(start(), HOUSE)
        assert "First Light" in page.text and not [h for h in page.hrefs if "/style/" in h]

    def test_no_way_to_a_shelf_that_we_do_not_know(self, client):
        assert not [h for h in get(client, HOUSE).hrefs if "/style/" in h]

    def test_the_shelf_has_the_name_of_the_genre(self, start, fake, use_map, monkeypatch):
        def style(slug, name, records, **other):
            return {"slug": slug, "name": name, "records": records, "use": "exact", "genres": ["tintechno"], **other}

        monkeypatch.setattr(pages, "_STYLES", [
            style("tins", "Tins", 90), style("tin-techno", "Tin techno", 7), style("tintechno", "TinTechno", 0),
            style("harbour-house", "Harbour House", 50, use="wide", genres=["harbourhouse"])])
        fake.records[1001]["styles"] = ["Tins", "Tin techno", "TinTechno", "Harbour House"]
        client = start()
        use_map(small_map.version_2())
        assert [h for h in get(client, "/genre/tintechno").hrefs if "/style/" in h] == [
            "https://yoyaku.io/style/tin-techno/"]
        assert not [h for h in get(client, "/genre/harbourhouse").hrefs if "/style/" in h]

    def test_no_card_needs_3d(self, start, fake):
        """People come here when the map cannot be drawn: a record opens on a plain page."""
        fake.records[1019].update(state="preorder")
        client = start()
        page = get(client, HOUSE)
        assert not [h for h in page.hrefs if h.startswith("/?") and "record=" in h]
        records = [h for h in page.hrefs if h.startswith("/record/")]
        assert "/record/ZZT001" in records and len(records) == len(page.images) > 1
        for path in records:
            get(client, path)

    def check_silent(self, client):
        page = get(client, HOUSE)
        assert "First Light" in page.text and "Next Light" in page.text
        assert "Records Disques Stock and prices are not confirmed at the moment." in page.text
        for word in ("€", "in stock", "Pre-order", "To reserve", "Held Copy"):
            assert word not in page.text
        assert "in stock" not in get(client, "/genres").text
        record = get(client, "/record/ZZT001").text
        assert "First Light" in record
        for word in ("€", "In stock", "Not available"):
            assert word not in record

    def test_silent_shop_leaves_the_records_without_price_and_stock(self, start, fake):
        fake.records[1019].update(state="preorder", title="Next Light")
        fake.records[1027].update(state="unavailable", title="Held Copy")
        client = start(**SHORT_MEMORY)
        fake.control({"error": 500})
        wait_until(client, lambda s: s["catalogue"]["stale"] and s["mode"] == "off")
        self.check_silent(client)
        # The next start finds the same list on the disk.
        self.check_silent(start(**SHORT_MEMORY))

    def test_list_too_old_but_shop_heard(self, start, fake):
        fake.records[1019].update(state="preorder", title="Next Light")
        client = start(**SHORT_MEMORY, SHOP_LIVE_MEMORY="0")
        fake.control({"error_page": 1})
        wait_until(client, lambda s: s["catalogue"]["stale"])
        assert client.get("/api/shop/live?ids=1001").json()["mode"] == "on"
        self.check_silent(client)

    @pytest.mark.parametrize("own, shops", [("off", "on"), ("preview", "on"), ("on", "off"),
                                            ("on", "preview")])
    def test_silent_shop_after_no_sale(self, start, fake, own, shops):
        fake.control({"mode": shops})
        client = start(SHOP_MODE=own, **SHORT_MEMORY)
        fake.control({"error": 500})
        wait_until(client, lambda s: s["catalogue"]["stale"] and s["mode"] == "off")
        page = get(client, HOUSE)
        assert "First Light" not in page.text and "not confirmed" not in page.text

    def test_long_list_is_cut_in_pages(self, start, fake):
        base = fake.records[1001]
        for n in range(PER_PAGE):
            fake.records[2000 + n] = {**base, "id": 2000 + n, "sku": f"MANY{n}", "title": f"Many {n}"}
        client = start(records=40 + PER_PAGE)
        first, second = get(client, HOUSE), get(client, f"{HOUSE}?page=2")
        assert f"{HOUSE}?page=2" in first.hrefs and HOUSE in second.hrefs
        listed = [h for p in (first, second) for h in p.hrefs if h.startswith("/record/")]
        assert len(first.images) == PER_PAGE and len(listed) == len(set(listed)) > PER_PAGE
        assert second.links["canonical"] == SITE + f"{HOUSE}?page=2"
        assert second.title == f"{GENRES[DEEP].name}: more records, page 2 | Disco World" != first.title
        assert "Records to know" in first.text and "Records to know" not in second.text
        for wrong in ("3", "0", "-1", "x", "1e3", "99999999999"):
            get(client, f"{HOUSE}?page={wrong}", status=404)

    def test_long_list_of_records_to_come(self, start, fake):
        base = fake.records[1001]
        for n in range(PER_PAGE + 3):
            fake.records[2000 + n] = {**base, "id": 2000 + n, "sku": f"SOON{n}", "title": f"Soon {n}",
                                      "state": "preorder"}
        client = start(records=40 + PER_PAGE + 3)
        first, second = get(client, HOUSE), get(client, f"{HOUSE}?later=2")
        count = sum(r["sku"].startswith("SOON") for r in fake.records.values())
        assert f"To reserve or coming soon ({count}) À réserver ou bientôt disponibles ({count})" in first.text
        assert f"To reserve or coming soon ({count})" in second.text
        assert f"{HOUSE}?later=2" in first.hrefs and HOUSE in second.hrefs
        soon = [{h for h in p.hrefs if h.startswith("/record/SOON")} for p in (first, second)]
        assert len(soon[0]) == PER_PAGE and len(soon[1]) == 3 and not soon[0] & soon[1]
        assert "Records in stock" in first.text and "Records in stock" not in second.text
        assert second.links["canonical"] == SITE + f"{HOUSE}?later=2"
        assert second.title != first.title and second.title != get(client, f"{HOUSE}?later=1").title
        assert client.get(f"{HOUSE}/?later=2", follow_redirects=False).headers["location"] == f"{HOUSE}?later=2"
        for wrong in ("later=3", "later=0", "later=x", "later=99999999999", "page=2&later=2"):
            get(client, f"{HOUSE}?{wrong}", status=404)

    def test_other_names(self, client, use_map):
        """A genre whose only other name is its own has none."""
        use_map(small_map.version_2(also=["TIN Techno", " "]))
        assert "Related names" not in get(client, "/genre/tintechno").text
        use_map(small_map.version_2(also=["Shed Music", "Tin Techno"]))
        assert "Related names Shed Music Open the map here Through the years" in get(client, "/genre/tintechno").text

    def test_genre_without_its_image(self, client, use_map):
        """A new map, before make_images.py was run."""
        use_map(small_map.version_2())
        page = get(client, "/genre/harbourhouse")
        assert page.meta["og:image"] == SITE + "/social-preview.png"
        check_sharing(page, "/genre/harbourhouse")
        assert client.get("/genre/harbourhouse/preview.png").status_code == 404


class TestBothLanguages:
    """The sentences of the purchase on the plain pages: English, then French, in the same size."""

    def pairs(self, page_text, *pairs):
        for english, french in pairs:
            assert f"{english} {french}" in page_text, english

    def test_list_of_a_genre(self, start, fake):
        fake.records[1019].update(state="preorder")
        client = start()
        page = get(client, HOUSE)
        n = re.search(r"Records in stock \((\d+)\)", page.text)[1]
        self.pairs(page.text,
                   (f"Records in stock ({n})", f"Disques en stock ({n})"),
                   ("You pay on yoyaku.io.", "Stock relevé à"),
                   ("To reserve or coming soon (1)", "À réserver ou bientôt disponibles (1)"),
                   ("Pre-order on yoyaku.io", "Précommande sur yoyaku.io"),
                   ("See it on yoyaku.io", "Voir sur yoyaku.io"))
        read = re.search(r"Stock read at (\d\d:\d\d) UTC on (\d{4})-(\d\d)-(\d\d)\.", page.text)
        months = ("janvier février mars avril mai juin juillet août septembre octobre novembre décembre").split()
        day = f"{read[4].lstrip('0')}(er)? {months[int(read[3]) - 1]} {read[2]}"
        assert re.search(rf"Stock relevé à {read[1]} UTC le {day}\. Vous payez sur yoyaku\.io\.", page.text)
        assert {"https://yoyaku.io/shipping-rates/", "https://yoyaku.io/fr/shipping-rates/"} <= set(page.hrefs)
        assert page.tongues["https://yoyaku.io/fr/shipping-rates/"] == ("fr", None)

    def test_a_record_says_when_its_stock_was_read(self, start):
        """The page may wait in a browser: it says of when it is, and waits one minute only."""
        client = start()
        answer = client.get("/record/ZZT001")
        assert re.search(r"In stock, .+Stock read at \d\d:\d\d UTC on \d{4}-\d\d-\d\d\.", answer.text, re.S)
        assert "max-age=60," in answer.headers["cache-control"]

    def test_number_in_the_list_of_genres(self, start):
        page = get(start(), "/genres")
        assert re.search(r"(\d+) in stock \1 en stock", page.text)

    def test_long_list(self, start, fake):
        base = fake.records[1001]
        for n in range(PER_PAGE):
            fake.records[2000 + n] = {**base, "id": 2000 + n, "sku": f"MANY{n}", "title": f"Many {n}"}
        client = start(records=40 + PER_PAGE)
        self.pairs(get(client, HOUSE).text, ("Older records", "Disques plus anciens"))
        self.pairs(get(client, f"{HOUSE}?page=2").text, ("Newer records", "Disques plus récents"))

    def test_record(self, start, fake):
        fake.records[1003].update(state="unavailable")
        client = start()
        page = get(client, "/record/ZZT001")
        self.pairs(page.text,
                   ("In stock, €10.00, French VAT included", "En stock, 10,00 €, TVA française comprise"),
                   ("Delivery from €4.50 in France", "Livraison à partir de 4,50 € en France"),
                   ("Other countries: taxes and delivery are settled at checkout.",
                    "Autres pays : taxes et livraison calculées au moment du paiement."),
                   ("See it on yoyaku.io", "Voir sur yoyaku.io"), ("See it on the map", "Voir sur la carte"))
        assert page.text.count("French VAT included") == 1
        assert "10,00\u00a0€" in client.get("/record/ZZT001").text
        self.pairs(get(client, "/record/ZZT005").text, ("To reserve on yoyaku.io", "À réserver sur yoyaku.io"))
        self.pairs(get(client, "/record/ZZT003").text,
                   ("Not available right now", "Pas disponible pour le moment"))

    def test_without_a_price_there_is_no_price_line(self, start, fake):
        client = start(SHOP_MODE="off")
        for path in (HOUSE, "/record/ZZT001", "/genres"):
            page = get(client, path)
            assert "Delivery" not in page.text and "checkout" not in page.text and "TVA" not in page.text

    def test_silent_list(self, start, fake):
        client = start(**SHORT_MEMORY)
        fake.control({"error": 500})
        wait_until(client, lambda s: s["catalogue"]["stale"] and s["mode"] == "off")
        page = get(client, HOUSE)
        self.pairs(page.text, ("Records", "Disques"),
                   ("Stock and prices are not confirmed at the moment.",
                    "Le stock et les prix ne sont pas confirmés pour le moment."))
        assert "Delivery" not in page.text

    @pytest.mark.parametrize("path, status, sentences", [
        ("/record/NOPE", 404, [("This record is not in our list", "Ce disque n’est pas dans notre liste"),
                               ("This one may have been sold.", "La liste contient les disques en stock."),
                               ("Go to yoyaku.io", "Aller sur yoyaku.io")]),
        (f"{HOUSE}?page=99", 404, [("There is no such page", "Cette page n’existe pas"),
                                   ("The list of records may be shorter now.",
                                    "La liste des disques est peut-être plus courte maintenant.")]),
    ])
    def test_way_out(self, start, path, status, sentences):
        self.pairs(get(start(), path, status=status).text, *sentences)

    def test_shop_not_known(self, client):
        self.pairs(get(client, "/record/ZZT001", status=404).text,
                   ("We cannot show this record at the moment",
                    "Nous ne pouvons pas afficher ce disque pour le moment"),
                   ("You may find it on yoyaku.io.", "Vous le trouverez peut-être sur yoyaku.io."))

    def test_french_is_marked_and_nothing_shrinks_it(self, start):
        response = start().get("/record/ZZT001").text
        assert response.count('<span class="fr" lang="fr">') >= 5
        style = response.split("<style>")[1].split("</style>")[0]
        assert ".w span.fr{display:block;font:inherit;color:inherit}" in style


class TestFrenchGenres:
    """The genres in French: the same facts at /fr, and no sentence left in English."""

    def test_the_two_pages_of_a_genre_know_each_other(self, client):
        for path in ("/genres", HOUSE):
            english, french = get(client, path), get(client, f"/fr{path}")
            assert (english.lang, french.lang) == ("en", "fr")
            assert english.alternates == french.alternates == {"en": SITE + path, "fr": f"{SITE}/fr{path}"}
            assert english.tongues[f"/fr{path}"] == ("fr", "fr") and french.tongues[path] == ("en", "en")
            assert french.links["canonical"] == f"{SITE}/fr{path}"
            check_sharing(french, f"/fr{path}")
            assert "/time.html" + (f"?g={DEEP}" if path == HOUSE else "") in french.main_links
            # From there on everything is in French, but the record, which has one page for both languages.
            assert not [h for h in french.main_links if h.startswith("/genre")]

    def test_no_text_of_the_map_stays_in_english(self, client):
        french = map_data.french()
        for slug, genre in GENRES.items():
            page = get(client, f"/fr{address(slug)}")
            shown = " ".join(page.main.split())
            whys = [r["why"] for r in WORLD.records[slug]] + [stop.note for stop in WORLD.stops.get(slug, [])]
            for text in (genre.text, *whys):
                assert " ".join(french[text].split()) in shown, text
                assert french[text] == text or " ".join(text.split()) not in shown
            assert not re.search("Led to|Records to know|Neighbours|on the walk|Born in|Related names", page.text)

    def test_the_sentences_of_the_pages_all_exist(self):
        """Each English sentence given to `_say` has its French, and each French one is used."""
        code = Path(pages.__file__).read_text(encoding="utf-8")
        said = json.loads((Path(pages.__file__).parent / "frame.fr.json").read_text(encoding="utf-8"))["said"]
        assert [s for s in re.findall(r'_say\(lang, "([^"]+)"', code) if s not in said] == []
        assert [s for s in said if f'"{s}"' not in code] == []
        for english, french in said.items():
            assert re.findall(r"{\w+}", english) == re.findall(r"{\w+}", french), english

    def test_buying_is_said_once_in_french(self, start, fake):
        fake.records[1019].update(state="preorder")
        client = start()
        page = get(client, f"/fr{HOUSE}")
        for words in ("Disques en stock (", "Stock relevé à", "Livraison à partir de 4,50 € en France",
                      "À réserver ou bientôt disponibles (1)", "Précommande sur yoyaku.io", "10,00 €"):
            assert words in page.text
        assert not re.search("Records in stock|Stock read|Delivery|Pre-order|See it|€10", page.text)
        assert re.search(r"\d+ en stock", get(client, "/fr/genres").text)

    def test_long_list(self, start, fake):
        base = fake.records[1001]
        for n in range(PER_PAGE):
            fake.records[2000 + n] = {**base, "id": 2000 + n, "sku": f"MANY{n}", "title": f"Many {n}"}
        client = start(records=40 + PER_PAGE)
        assert f"/fr{HOUSE}?page=2" in get(client, f"/fr{HOUSE}").hrefs
        second = get(client, f"/fr{HOUSE}?page=2")
        assert f"/fr{HOUSE}" in second.main_links and f"{HOUSE}?page=2" in second.hrefs
        assert "la suite des disques, page 2" in second.title
        assert second.alternates["en"] == f"{SITE}{HOUSE}?page=2"

    def test_other_ways_to_write_the_address(self, client):
        for asked, exact in (("/fr/genres/", "/fr/genres"), ("/FR/Genres", "/fr/genres"),
                             ("/fr/genre/dub-techno", "/fr/genre/dubtechno")):
            answer = client.get(asked, follow_redirects=False)
            assert (answer.status_code, answer.headers["location"]) == (301, exact)
        lost = get(client, "/fr/genre/nope", status=404)
        assert lost.lang == "fr" and "Ce genre n’est pas sur la carte" in lost.title
        assert "/fr/genres" in lost.main_links and "map" not in lost.main
        assert "https://yoyaku.io/fr/" in lost.main_links


class TestAllGenres:
    def test_list(self, client):
        page = get(client, "/genres")
        listed = [h for h in page.hrefs if h.startswith("/genre/")]
        assert sorted(unquote(h.removeprefix("/genre/")) for h in listed) == sorted(GENRES)
        for genre in GENRES.values():
            assert " ".join(genre.family.split()) in page.text
        check_sharing(page, "/genres")

    def test_number_of_records(self, start):
        client, genre = start(), GENRES[DEEP]
        shown = re.search(rf"{genre.name} {genre.period} (\d+) in stock", get(client, "/genres").text)
        assert f"Records in stock ({shown[1]})" in get(client, HOUSE).text


class TestRecord:
    def test_a_long_title_is_cut_between_two_words(self, start, fake):
        words = "First Light " + " ".join(f"word{n}" for n in range(20))
        fake.records[1001].update(title=words[:120].rstrip(), artists=["Nora Plume"])
        client = start()
        response = client.get("/record/ZZT001")
        page = get(client, "/record/ZZT001")
        whole = f"Nora Plume: {fake.records[1001]['title']}"
        assert len(page.title) <= 65 and page.title.endswith(" | Disco World")
        cut = page.title.removesuffix(" | Disco World")
        assert cut.endswith("…") and whole.startswith(cut[:-1]) and whole[len(cut) - 1] == " "
        assert f"<h1>{fake.records[1001]['title']}</h1>" in response.text

    def test_page(self, start, server):
        client = start()
        page = get(client, "/record/ZZT001")
        assert "First Light Nora Plume" in page.text
        assert "In stock, €10.00, French VAT included" in page.text
        assert page.text.count("€") == 4  # the price and the lowest delivery, each in two languages
        genres = client.get("/api/shop/record/ZZT001").json()["record"]["genres"]
        assert f"/?genre={genres[0]}&record=ZZT001" in page.hrefs
        assert {address(g) for g in genres} <= set(page.hrefs)
        assert f"{server.url}/release/1001/" in page.hrefs
        assert page.links["canonical"] == f"{server.url}/release/1001/"
        assert page.meta["robots"] == "noindex,follow"
        assert page.meta["og:title"] == "Nora Plume: First Light"
        assert page.meta["og:image"] == f"{server.url}/cover/1001.svg"
        assert page.meta["twitter:card"] == "summary"
        assert page.data == []  # sold elsewhere: no Product data
        check_sharing(page, "/record/ZZT001")

    def test_reference_with_a_slash(self, start):
        client = start()
        for path in ("/record/9%2FZ", "/record/9/Z", "/record/9%2fz"):
            check_sharing(get(client, path), "/record/9%2FZ")

    def test_no_sale_no_price(self, start):
        page = get(start(SHOP_MODE="off"), "/record/ZZT001")
        assert "First Light" in page.text
        for word in ("€", "In stock", "Not available"):
            assert word not in page.text

    def test_held_by_the_shop(self, start, fake):
        fake.records[1001].update(state="unavailable")
        page = get(start(), "/record/ZZT001")
        assert "Not available right now" in page.text
        assert "€" not in page.text and "In stock" not in page.text

    def test_reserve(self, start):
        page = get(start(), "/record/ZZT005")
        assert "To reserve on yoyaku.io" in page.text and "In stock" not in page.text

    def test_without_cover(self, start):
        client = start()
        record = shop_routes._shop.catalogue.current.find("ZZT001")
        record["image"] = {"thumb": None, "large": None}
        page = get(client, "/record/ZZT001")
        assert page.images == [] and page.meta["og:image"] == SITE + "/social-preview.png"
        get(client, HOUSE)

    @pytest.mark.parametrize("trouble", [{"error": 500}, {"published": False}])
    def test_no_list_at_all(self, start, fake, trouble):
        fake.control(trouble)
        page = get(start(records=0), "/record/ZZT001", status=503)
        assert page.headers["retry-after"] and "no-store" in page.headers["cache-control"]
        self.check_says_nothing_of_the_record(page)

    def test_without_shop(self, client):
        self.check_says_nothing_of_the_record(get(client, "/record/ZZT001", status=404))

    def check_says_nothing_of_the_record(self, page):
        assert "We cannot show this record at the moment" in page.text
        assert "sold" not in page.text and "again" not in page.text
        assert "https://yoyaku.io/" in page.hrefs

    def test_no_longer_in_the_list(self, start):
        assert "may have been sold" in get(start(), "/record/GONE1", status=404).text

    @pytest.mark.parametrize("own, shops", [("off", "on"), ("preview", "on"), ("on", "off"),
                                            ("on", "preview")])
    def test_not_in_the_list_of_a_shop_that_does_not_sell_here(self, start, fake, own, shops):
        fake.control({"mode": shops})
        page = get(start(SHOP_MODE=own), "/record/GONE1", status=404)
        assert "This record is not in our list" in page.text
        assert "You may find it on yoyaku.io. Vous le trouverez peut-être sur yoyaku.io." in page.text
        assert "sold" not in page.text and "vendu" not in page.text

    @pytest.mark.parametrize("environment, trouble, heard", [
        (SHORT_MEMORY, {"error": 500}, False),
        ({**SHORT_MEMORY, "SHOP_LIVE_MEMORY": "0"}, {"error_page": 1}, True),
    ])
    def test_not_in_the_list_of_a_silent_shop(self, start, fake, environment, trouble, heard):
        """The list is old: the record may be in the shop today."""
        client = start(**environment)
        fake.control(trouble)
        wait_until(client, lambda s: s["catalogue"]["stale"] and (heard or s["mode"] == "off"))
        if heard:
            assert client.get("/api/shop/live?ids=1001").json()["mode"] == "on"
        page = get(client, "/record/GONE1", status=503)
        assert page.headers["retry-after"]
        self.check_says_nothing_of_the_record(page)


class TestAlmostTheAddress:
    def check_moved(self, client, asked, exact):
        for method in ("GET", "HEAD"):
            response = client.request(method, asked, follow_redirects=False)
            assert (response.status_code, response.headers["location"]) == (301, exact)

    @pytest.mark.parametrize("asked, exact", [
        ("/genre/harbourhouse/", "/genre/harbourhouse"),
        ("/genre/HarbourHouse", "/genre/harbourhouse"),
        ("/genre/HarbourHouse//?page=2&x=1", "/genre/harbourhouse?page=2"),
        ("/genre/harbourhouse/?page=//other.example", "/genre/harbourhouse"),
        ("/genre/Kettle%2F&Dub/", "/genre/kettle%252f%26dub"),
        ("/genres/", "/genres"), ("/legal/", "/legal"), ("/privacy/", "/privacy"), ("/credits/", "/credits"),
        ("/fr/legal/", "/fr/legal"), ("/fr/privacy/", "/fr/privacy"),
        ("/Genres", "/genres"), ("/LEGAL/", "/legal"), ("/Privacy?x=1", "/privacy"),
        ("/FR/Legal", "/fr/legal"), ("/fr/PRIVACY/", "/fr/privacy"),
    ])
    def test_page(self, client, use_map, asked, exact):
        use_map(small_map.version_2())
        self.check_moved(client, asked, exact)
        assert client.get(exact.partition("?")[0], follow_redirects=False).status_code == 200

    @pytest.mark.parametrize("asked, exact", [
        ("/genre/dockhouse", "/genre/harbourhouse"),
        ("/genre/DockHouse/", "/genre/harbourhouse"),
        ("/genre/dockhouse?page=2", "/genre/harbourhouse"),
        ("/genre/old%252ftin", "/genre/tintechno"),
        ("/genre/old%2ftin", "/genre/tintechno"),
        ("/genre/dockhouse/preview.png", "/genre/harbourhouse/preview.png"),
    ])
    def test_genre_of_an_earlier_map(self, client, use_map, asked, exact):
        use_map(small_map.version_2())
        self.check_moved(client, asked, exact)
        assert "dockhouse" not in client.get("/sitemap.xml").text + client.get("/genres").text

    def test_a_genre_by_any_of_its_names(self, client, use_map):
        """As people write them, and as the shop does: /style/dub-techno/."""
        for slug, genre in GENRES.items():
            for name in (genre.name.replace(" ", "-"), genre.name.lower(), slug.replace("and", "-and-")):
                response = client.get("/genre/" + quote(name, safe=""), follow_redirects=False)
                assert response.headers.get("location", address(slug)) == address(slug)
                assert response.status_code in (200, 301)
        files = small_map.version_2()
        files["map.json"]["moved"]["kettlestep"] = "tintechno"
        files["genres.json"]["genres"]["tintechno"]["also"] = ["Harbour House", "?!"]
        use_map(files)
        for asked, exact in (
            ("/genre/dock-house", "/genre/harbourhouse"),
            ("/genre/D%20H/?page=2", "/genre/harbourhouse"),
            ("/genre/dock-house/preview.png", "/genre/harbourhouse/preview.png"),
            ("/genre/harbour-house", "/genre/harbourhouse"),  # its own name, not another name of Tin Techno
            ("/genre/kettle-step", "/genre/kettle%252f%26dub"),
            ("/genre/kettlestep", "/genre/tintechno"),  # an address of an earlier map keeps its meaning
        ):
            self.check_moved(client, asked, exact)
        assert client.get("/genre/--", follow_redirects=False).status_code == 404

    def test_a_genre_of_today_never_moves(self, client, use_map):
        files = small_map.version_2()
        files["map.json"]["moved"]["harbourhouse"] = "tintechno"
        use_map(files)
        assert client.get("/genre/harbourhouse", follow_redirects=False).status_code == 200
        self.check_moved(client, "/genre/HarbourHouse/", "/genre/harbourhouse")

    @pytest.mark.parametrize("path", ["/", "/legals", "/fr", "/fr/credits", "/favicon.ico"])
    def test_no_other_address_is_taken(self, client, path):
        response = client.get(path, follow_redirects=False)
        assert (response.status_code, response.json()) == (404, {"detail": "Not Found"})

    @pytest.mark.parametrize("path", ["/legal", "/fr/legal", "/genres", HOUSE])
    def test_the_host_header_changes_nothing(self, client, path):
        headers = {"host": "other.example/there?"}
        assert client.get(path, headers=headers).text == client.get(path).text
        response = client.get(path + "/", headers=headers, follow_redirects=False)
        assert (response.status_code, response.headers["location"]) == (301, path)

    def test_record(self, start):
        client = start()
        for asked, exact in (("/record/zzt001/", "/record/ZZT001"), ("/record/9%2FZ/", "/record/9%2FZ")):
            self.check_moved(client, asked, exact)


class TestNotFound:
    @pytest.mark.parametrize("path", [
        "/genre/nope", "/genre/", "/genre/../data", "/genre/%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "/genre/%00", "/genre/a/b/c", "/genre/" + "a" * 3000, "/genre/%3Cscript%3E",
        "/record/NOPE", "/record/", "/record/%3Cimg%20src=x%3E", "/record/%F0%9F%8E%B5",
    ])
    def test_way_out(self, client, path):
        response = client.get(path)
        if path == "/genre/../data":  # the client itself shortens this one
            assert response.status_code == 404
            return
        page = get(client, path, status=404)
        assert {"/genres", "/", "https://yoyaku.io/"} <= set(page.hrefs)
        assert page.headers["cache-control"] == "no-store, no-transform"
        assert page.meta["robots"] == "noindex"
        assert "canonical" not in page.links

    @pytest.mark.parametrize("path", ["/genre/nope/preview.png", "/genre/..%2f..%2fmain/preview.png"])
    def test_image(self, client, path):
        assert client.get(path).status_code == 404


class TestEscaping:
    def test_text_of_the_shop(self, start, fake):
        fake.records[1001].update(title=NASTY, artists=[NASTY], labels=[NASTY], format=NASTY)
        client = start()
        shown = NASTY.replace("&amp;", "&")
        for path in (HOUSE, "/record/ZZT001", "/genres"):
            page = get(client, path)  # Page refuses any script and any on… attribute
            assert path == "/genres" or shown in page.text
            assert "default-src 'none'" in page.headers["content-security-policy"]
        assert get(client, "/record/ZZT001").meta["og:title"] == f"{shown}: {shown}"

    def test_characters_that_html_forbids(self, start):
        client = start()
        shop_routes._shop.catalogue.current.find("ZZT001").update(
            title="A\0B\x07C\x1b\x7f\x85\ud800\ufffe D\u200d🎵é", artists=["\0"])
        for path in (HOUSE, "/record/ZZT001"):
            response = client.get(path)
            assert response.status_code == 200 and "ABC D\u200d🎵é" in response.text
            assert not re.search("[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufffe]", response.text)

    def test_text_of_the_map(self, client, use_map):
        files = small_map.version_2(name=NASTY, also=[NASTY + "2"], period=NASTY, family=NASTY, text=NASTY)
        shown = 3  # the way here, the title, the family
        if "genres.json" in files:
            # And period, birthplace, other name, text, one reason, "Led to NAME: REASON", four of a chosen
            # record, two of a walk.
            shown = 16
            files["genres.json"]["genres"]["tintechno"]["records"] = [
                {**small_map.RECORD, **dict.fromkeys(("artist", "title", "label", "why"), NASTY)}]
            files["genres.json"]["walks"] = [{"id": "nasty", "title": NASTY, "text": NASTY, "stops": [
                {"genre": "tintechno", "note": NASTY}]}]
            files["map.json"]["families"][0]["text"] = NASTY
            files["genres.json"]["genres"]["tintechno"].update(birthplace=NASTY)
            for step in files["genres.json"]["genres"]["tintechno"]["next"]:
                step.update(reason=NASTY)
        use_map(files)
        page = get(client, "/genre/tintechno")
        assert page.text.count(NASTY) == shown
        assert page.data[0]["@graph"][0]["itemListElement"][2]["name"] == NASTY
        assert page.text.count(NASTY) and NASTY in get(client, "/genres").text


class TestTexts:
    """Legal notice, privacy and credits."""

    ADDRESSES = {"legal": "/legal", "privacy": "/privacy", "credits": "/credits",
                 "legal.fr": "/fr/legal", "privacy.fr": "/fr/privacy"}

    @pytest.mark.parametrize("name", ADDRESSES)
    def test_word_for_word(self, client, name):
        """The words and the links of the page are those of the file, without its signs."""
        text = (TEXTS / f"{name}.md").read_text(encoding="utf-8").replace("{phone}", PHONE)
        path = self.ADDRESSES[name]
        page = get(client, path)
        link = re.compile(r"\[(.*?)\]\((.*?)\)")
        assert page.main_links == [address for _, address in link.findall(text)] != []
        words = re.sub(r"(?m)^(#+|-) |\*\*|`", "", link.sub(r"\1", text))
        assert page.main.split() == words.split()
        assert {"h1", "h2", "ul", "strong"} <= page.tags
        check_sharing(page, path)
        assert page.links["canonical"] == SITE + path

    def test_nothing_else_is_published(self):
        """Notes about a text stay out of this public repository."""
        assert {p.name for p in TEXTS.iterdir()} == {f"{name}.md" for name in self.ADDRESSES}
        for path in TEXTS.iterdir():
            assert path.read_text(encoding="utf-8").startswith("# ")
            assert "<!--" not in path.read_text(encoding="utf-8")

    @pytest.mark.parametrize("name", ADDRESSES)
    def test_nothing_is_left_to_settle(self, name):
        """A commit whose tests fail does not go online: neither does an open question."""
        text = (TEXTS / f"{name}.md").read_text(encoding="utf-8")
        assert not re.search(r"to confirm|todo|\btb[cd]\b|\?\?|xxx|lorem", text, re.I)
        if name in ("legal", "privacy"):
            changed = re.search("(?m)^Last updated: (.*)$", text)[1]
            day = datetime.strptime(changed, "%d %B %Y")
            # The French text is corrected the same day as the English one.
            french = (TEXTS / f"{name}.fr.md").read_text(encoding="utf-8")
            months = ("janvier février mars avril mai juin juillet août septembre octobre "
                      "novembre décembre").split()
            said = f"{'1er' if day.day == 1 else day.day} {months[day.month - 1]} {day.year}"
            assert re.search(r"(?m)^Dernière mise à jour\s: (.*)$", french)[1] == said

    @pytest.mark.parametrize("name", ["legal", "privacy"])
    def test_each_language_leads_to_the_other(self, client, name):
        english, french = get(client, f"/{name}"), get(client, f"/fr/{name}")
        assert (english.lang, french.lang) == ("en", "fr")
        both = {"en": f"{SITE}/{name}", "fr": f"{SITE}/fr/{name}"}
        assert english.alternates == french.alternates == both
        assert french.main_links[0] == f"/{name}" and french.tongues[f"/{name}"] == ("en", "en")
        assert english.main_links[0] == f"/fr/{name}" and english.tongues[f"/fr/{name}"] == ("fr", "fr")
        assert "Lire cette page en français" in english.main and "Read this page in English" in french.main

    @pytest.mark.parametrize("name", ["legal", "privacy"])
    def test_the_french_frame(self, client, name):
        response = client.get(f"/fr/{name}")
        for words in ('aria-label="Fil d’Ariane"', 'aria-label="À propos de ce site"'):
            assert words in response.text
        page = get(client, f"/fr/{name}")
        assert page.hrefs[-8:] == [
            "/", "/fr/genres", "https://yoyaku.io/fr/", "/fr/legal", "/fr/privacy", "/credits",
            "/third-party-licenses.html", pages.SOURCE]
        for words in ("Disco World est réalisé par YOYAKU", "La carte", "Tous les genres", "Mentions légales",
                      "Confidentialité", "Crédits", "Licences", "Code source (AGPL-3.0)"):
            assert words in page.text
        for words in ("is made by", "The map", "All genres", "Third-party"):
            assert words not in page.text

    @pytest.mark.parametrize("name, kept", [
        ("privacy", ["Your basket", "What you sent to the shop, and when", "Your kept records",
                     "Videos switched off, if you did so", "Your language for buying", "The shop preview key",
                     "Single-letter keys turned off", "Your walk and the records you heard"]),
        ("privacy.fr", ["Votre panier", "Ce que vous avez envoyé à la boutique, et quand", "Vos favoris",
                        "Les vidéos désactivées, si vous l’avez choisi", "Votre langue pour acheter", "La clé d’aperçu de la boutique",
                        "Les raccourcis à une lettre désactivés", "Votre parcours et les disques écoutés"]),
    ])
    def test_what_is_kept_on_the_device(self, name, kept):
        """What the design names as stored in the browser, and nothing else; no microphone."""
        text = (TEXTS / f"{name}.md").read_text(encoding="utf-8")
        listed = re.search("(?m)^## (?:What stays on your device|Ce qui reste sur votre appareil)$"
                           r"(?:(?!\n- ).)*\n((?:- [^\n]*\n)+)", text, re.S)[1]
        assert [re.match(r"- \*\*(.*?)\s*[:,]\*\*", line)[1] for line in listed.splitlines()] == kept
        assert not re.search(r"microphone|\bmicro\b|welcome|bienvenue", text, re.I)

    def test_the_sentences_settled_last(self):
        texts = {name: (TEXTS / f"{name}.md").read_text(encoding="utf-8") for name in self.ADDRESSES}
        assert ("- For online orders you have 14 days after delivery to withdraw, except where the law "
                "provides otherwise. You pay the return costs.") in texts["legal"]
        assert ("As soon as a cover is shown, or when you play an excerpt, that server receives your IP "
                "address, as with any web page.") in texts["privacy"]
        assert ("**What you sent to the shop, and when:** 30 days at most") in texts["privacy"]
        assert ("**Your language for buying:** until you clear your browser") in texts["privacy"]
        for name in ("privacy", "privacy.fr"):  # the only place that leads to the switch of the videos
            assert texts[name].count("](/#youtube-choice)") == 1

    def test_the_phone_number_is_written_once(self, client):
        for name in ("legal", "legal.fr"):
            assert (TEXTS / f"{name}.md").read_text(encoding="utf-8").count("{phone}") == 1
        for path in ("/legal", "/fr/legal"):
            assert PHONE in get(client, path).text
        written = [p for p in TEXTS.parent.rglob("*") if p.suffix in (".py", ".md", ".json")
                   and PHONE in p.read_text(encoding="utf-8")]
        assert written == [TEXTS.parent / "words.py"]

    def test_who_wrote_the_descriptions(self):
        """The site may call them its own only once those of the first map are gone."""
        text = (TEXTS / "credits.md").read_text(encoding="utf-8")
        assert "written by YOYAKU" in text


class TestEveryPage:
    PATHS = ["/genres", HOUSE, "/record/ZZT001", "/legal", "/privacy", "/credits", "/genre/nope"]
    FRENCH = ["/fr/legal", "/fr/privacy", "/fr/genres", f"/fr{HOUSE}"]

    def test_links_that_every_page_owes(self, start):
        client = start()
        for path in self.PATHS:
            page = get(client, path, status=404 if path == "/genre/nope" else 200)
            footer = page.hrefs[-10:]
            assert footer == [
                "/", "/genres", "https://yoyaku.io/", "/legal", "/fr/legal", "/privacy", "/fr/privacy",
                "/credits", "/third-party-licenses.html", "https://github.com/yoyaku-group/disco-gy-world"]
            assert page.tongues["/fr/legal"] == page.tongues["/fr/privacy"] == ("fr", "fr")

    def test_every_link_to_this_site_leads_somewhere(self, start):
        """To a page, to a file of the site, or to the list of licences that its build writes."""
        client, tried = start(), set()
        for path in self.PATHS + self.FRENCH:
            page = get(client, path, status=404 if path == "/genre/nope" else 200)
            tried |= {urlsplit(h).path for h in page.hrefs if h.startswith("/")}
        assert {"/", "/fonts/OFL-SpaceGrotesk.txt"} < tried
        assert "fileName: 'third-party-licenses.txt'" in (WEB / "vite.config.js").read_text(encoding="utf-8")
        for address in tried - {"/", "/third-party-licenses.html"}:
            files = [folder / address.lstrip("/") for folder in (WEB / "public", WEB)]  # /time.html is a page of the build
            assert any(f.is_file() for f in files) or client.get(address).status_code == 200, address

    def test_nothing_comes_from_elsewhere(self, start, server):
        client = start()
        for path in self.PATHS + self.FRENCH:
            page = get(client, path, status=404 if path == "/genre/nope" else 200)
            assert len(page.loaded) >= 5
            for resource in page.loaded:
                assert re.match(rf"/(?!/)|{re.escape(server.url)}/", resource), resource
            assert page.headers["content-security-policy"] == (
                f"default-src 'none'; img-src 'self' {server.url}; style-src 'unsafe-inline'; "
                "font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'")
            assert "no-transform" in page.headers["cache-control"]


class TestInFrontOfTheApi:
    def test_docker_server(self):
        """It sends these pages to the API, and leaves the map and its files alone."""
        text = (WEB / "nginx.conf").read_text(encoding="utf-8")
        rule = re.search(r"location ~ (\S+) \{\s+proxy_pass http://api:8787;", text)[1]
        # The route for capitals answers the addresses listed beside it, written otherwise.
        ours = [re.sub("{.*}", "A/B 1", r.path) for r in pages.router.routes if ":pagename" not in r.path]
        assert {"/fr/legal", "/fr/privacy/"} < set(ours)
        assert {"/sitemap.xml", "/genre/A/B 1/preview.png", "/record/A/B 1", "/genres/"} < set(ours)
        assert [p for p in (*ours, "/api/health") if not re.search(rule, p)] == []
        for path in ("/", "/index.html", "/genresque", "/legal.css", "/data/map.json", "/third-party-licenses.html"):
            assert not re.search(rule, path)


class TestStructuredData:
    def test_genre(self, client):
        trail = get(client, HOUSE).data[0]["@graph"]
        assert [d["@type"] for d in trail] == ["BreadcrumbList"]
        steps = trail[0]["itemListElement"]
        assert [(s["position"], s["name"], s["item"]) for s in steps] == [
            (1, "Disco World", SITE + "/"), (2, "Genres", SITE + "/genres"),
            (3, GENRES[DEEP].name, SITE + HOUSE),
        ]

    def test_shop_is_described_where_its_address_is_shown(self, client):
        page = get(client, "/genres")
        store = page.data[0]["@graph"][1]
        assert store["@type"] == "MusicStore"
        for field in ("streetAddress", "postalCode", "addressLocality"):
            assert store["address"][field] in page.text


class TestSitemap:
    NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"

    def read(self, client):
        response = client.get("/sitemap.xml")
        assert response.headers["content-type"].startswith("application/xml")
        return {u.find(self.NS + "loc").text: u.find(self.NS + "lastmod").text
                for u in ET.fromstring(response.text)}

    def test_each_address_answers_and_is_its_own_canonical(self, client):
        urls = self.read(client)
        texts = {f"{SITE}{path}" for path in ("/legal", "/fr/legal", "/privacy", "/fr/privacy")}
        assert len(urls) == 8 + 2 * len(GENRES) and {SITE + "/", SITE + "/time.html"} | texts <= urls.keys()
        for url in urls.keys() - {SITE + "/", SITE + "/time.html"}:  # these two are files
            assert get(client, url.removeprefix(SITE)).links["canonical"] == url
        genres = {SITE + root + address(slug) for slug in GENRES for root in ("", "/fr")}
        assert {urls[url] for url in genres} == {max(WORLD.date, pages.GENRE_PAGES_DATE)}
        assert {day for url, day in urls.items() if url not in texts | genres} == {WORLD.date}
        for url in texts:
            said = re.search("(?m)^Last updated: (.*)$",
                             (TEXTS / f"{url.rsplit('/', 1)[1]}.md").read_text(encoding="utf-8"))[1]
            assert urls[url] == datetime.strptime(said, "%d %B %Y").date().isoformat()

    def test_a_new_record_changes_the_date(self, start, fake):
        fake.records[1003].update(added_at="2999-01-01")  # not yet: the date is not believed
        urls = self.read(start())
        assert urls[SITE + HOUSE] == max("2026-12-01", WORLD.date, pages.GENRE_PAGES_DATE)
        assert max(urls.values()) < "2999"


class TestHead:
    @pytest.mark.parametrize("path", ["/genres", HOUSE, "/record/NOPE", "/legal", "/privacy",
                                      "/fr/genres", f"/fr{HOUSE}",
                                      "/fr/legal", "/fr/privacy", "/credits", "/sitemap.xml",
                                      f"{HOUSE}/preview.png"])
    def test_same_answer_without_body(self, client, path):
        full, head = client.get(path), client.head(path)
        assert head.status_code == full.status_code
        assert head.headers["content-type"] == full.headers["content-type"]


def png_size(path):
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    return struct.unpack(">II", data[16:24])


class TestImages:
    def test_each_genre_has_its_image(self, client):
        assert {p.name for p in PREVIEWS.glob("*")} == {preview_file(s) for s in GENRES}
        assert len({preview_file(s) for s in GENRES}) == len(GENRES)
        for slug, genre in GENRES.items():
            path = PREVIEWS / preview_file(slug)
            assert png_size(path) == (1200, 630) and path.stat().st_size < 100_000
            # Drawn for another name? Run python -m packages.api.pages.make_images
            assert b"Title\0\0\0\0\0" + genre.name.encode() in path.read_bytes(), slug
            image = get(client, address(slug)).meta["og:image"]
            assert image == f"{SITE}{address(slug)}/preview.png"
            response = client.head(urlsplit(image).path)
            assert response.status_code == 200 and response.headers["content-type"] == "image/png"

    def test_site(self):
        assert png_size(WEB / "public" / "social-preview.png") == (1200, 630)
        icons = WEB / "public" / "icons"
        assert png_size(icons / "apple-touch-icon.png") == (180, 180)
        assert png_size(icons / "icon-192.png") == (192, 192)
        assert png_size(icons / "icon-512.png") == (512, 512)
        assert png_size(icons / "icon-maskable-512.png") == (512, 512)


class TestNumberOfGenres:
    """It changes with the map, so it is not written anywhere."""
    COUNT = re.compile(r"\d[\d,.]*\s+(\w+\s+){0,2}(genres|scenes|families)", re.I)

    def test_files(self):
        folder = TEXTS.parent
        files = [WEB / "index.html", WEB / "vite.config.js", folder / "README.md",
                 *folder.glob("*.py"), *folder.glob("*.css"), *TEXTS.glob("*.md")]
        assert len(files) > 8
        for path in files:
            assert not self.COUNT.search(path.read_text(encoding="utf-8")), path

    def test_pages(self, client, use_map):
        use_map(small_map.version_2())  # three genres in two families, and no other 2 or 3
        for path in ("/genres", "/genre/tintechno", "/legal", "/fr/legal", "/privacy", "/fr/privacy",
                     "/credits"):
            page = get(client, path)
            for text in (page.text, page.title, *page.meta.values()):
                assert not self.COUNT.search(text)
        page = get(client, "/genres")
        for text in (page.main, page.title, page.meta["description"]):
            assert not re.search(r"\b([23]|two|three)\b", text, re.I)


class TestHome:
    def test_head_of_the_page_of_the_years(self):
        """It can be found and shared: it has its own title, picture and place in the sitemap."""
        text = (WEB / "time.html").read_text(encoding="utf-8")
        meta = dict(re.findall(r'<meta (?:name|property)="([^"]+)" content="([^"]*)"', text))
        assert "robots" not in meta and f'<link rel="canonical" href="{SITE}/time.html"' in text
        assert meta["og:title"] in text.split("</title>")[0] and len(meta["description"]) <= 155
        assert meta["og:image"] == SITE + "/time-preview.png"
        assert png_size(WEB / "public" / "time-preview.png") == (1200, 630)

    def test_head(self):
        text = (WEB / "index.html").read_text(encoding="utf-8")
        head = text[: text.index("</head>")]
        meta = dict(re.findall(r'<meta (?:name|property)="([^"]+)" content="([^"]*)"', head))
        assert "viewport-fit=cover" in meta["viewport"] and meta["theme-color"]
        assert f'<link rel="canonical" href="{SITE}/"' in head
        for name in ("description", "og:title", "og:description", "og:image", "twitter:card"):
            assert meta[name]
        assert (meta["og:image:width"], meta["og:image:height"]) == ("1200", "630")
        for address in re.findall(r'<link rel="[^"]*icon"[^>]* href="([^"]+)"', head):
            assert (WEB / "public" / address.lstrip("/")).is_file()
        data = json.loads(re.search(r'ld\+json">(.*?)</script>', head, re.S)[1])
        assert data["@type"] == "WebSite" and data["publisher"]["url"] == "https://yoyaku.io/"

    def test_without_javascript(self):
        text = (WEB / "index.html").read_text(encoding="utf-8")
        shown = re.search("<body>.*<noscript>(.*?)</noscript>", text, re.S)[1]
        for path in ("/genres", "/legal", "/privacy", "/credits", "/third-party-licenses.html", pages.SOURCE):
            assert f'href="{path}"' in shown

    def test_manifest_icons_exist(self):
        text = (WEB / "vite.config.js").read_text(encoding="utf-8")
        icons = re.findall(r"src: '(/icons/[^']+)', sizes: '(\d+)x\d+'.*purpose: '(\w+)'", text)
        assert {(size, purpose) for _, size, purpose in icons} == {
            ("192", "any"), ("512", "any"), ("512", "maskable")}
        for path, size, _ in icons:
            assert png_size(WEB / "public" / path.lstrip("/")) == (int(size), int(size))

    def test_robots(self):
        lines = (WEB / "public" / "robots.txt").read_text().splitlines()
        assert "Disallow: /api/" in lines and f"Sitemap: {SITE}/sitemap.xml" in lines
        assert not (WEB / "public" / "sitemap.xml").exists()  # it would hide the one of the API
