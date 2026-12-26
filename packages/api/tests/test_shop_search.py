"""Search in records and genres, and the correspondence between styles and genres."""

import json
import random

import pytest

from packages.api import map_data
from packages.api.shop import catalogue as catalogue_module
from packages.api.shop.catalogue import Catalogue, _Entry
from packages.api.shop.config import ShopSettings
from packages.api.shop.records import clean_record
from packages.api.shop import text
from packages.api.shop.styles import MAP_FILE, StyleMap, genres_of, neighbours
from packages.api.shop.text import compact, fold, genre_score

GENRES = list(map_data.current().listed.values())


def catalogue(*rows) -> Catalogue:
    return Catalogue([
        clean_record({"id": n, "sku": sku, "title": title, "artists": [artist], "labels": [label]},
                     ShopSettings())
        for n, (sku, title, artist, label) in enumerate(rows, 1)
    ], 0)


SHELF = catalogue(
    ("ABC-01", "Été à Málaga", "Björn Åkerfält", "Café Lointain"),
    ("ABC 010", "Don't Wait Up", "The Tin Kettles", "Kettle & Sons"),
    ("ABC02.5", "Deep Water", "Søren Løv", "The Long Corridor"),
    ("DSR/X21", "Warehouse Notes", "The The", "Sound Stream"),
    ("9/X", "Untitled", "Mr. K", "ABC"),
    ("ZZ7", "Waiting Room", "!!!", "R & B Archive"),
)


def skus(q: str) -> list:
    return [r["sku"] for r in SHELF.search(q, 20)]


class TestRecordSearch:
    @pytest.mark.parametrize("q", ["", "   ", "&&&", "zzzzzz", "water deeper", "house"])
    def test_no_answer(self, q):
        assert skus(q) == []

    @pytest.mark.parametrize("q,sku", [
        ("ete a malaga", "ABC-01"), ("ÉTÉ", "ABC-01"), ("bjorn akerfalt", "ABC-01"),
        ("cafe", "ABC-01"), ("soren lov", "ABC02.5"),
        ("dont wait up", "ABC 010"), ("don’t wait", "ABC 010"),
        ("kettle and sons", "ABC 010"), ("Kettle & Sons", "ABC 010"), ("kettle sons", "ABC 010"),
        ("tin kettles", "ABC 010"), ("the tin kettles", "ABC 010"), ("long corridor", "ABC02.5"),
        ("the the", "DSR/X21"), ("soundstream", "DSR/X21"), ("sound stream", "DSR/X21"),
        ("dsr x21", "DSR/X21"), ("DSRX21", "DSR/X21"), ("dsr-x21", "DSR/X21"), ("9x", "9/X"),
        ("abc02.5", "ABC02.5"), ("abc 025", "ABC02.5"), ("!!!", "ZZ7"), ("r&b", "ZZ7"),
        ("water soren", "ABC02.5"), ("wai", "ZZ7"), ("x21", "DSR/X21"), ("waitup", "ABC 010"),
    ])
    def test_found_first(self, q, sku):
        assert skus(q)[0] == sku

    @pytest.mark.parametrize("q,sku", [
        ("amour", "FR1"), ("exces d'amour", "FR1"), ("exces damour", "FR1"), ("argent", "FR2"),
        ("l’argent", "FR2"), ("here an", "FR3"), ("here and", "FR3"), ("here and now", "FR3"),
        ("here and th", "FR3"), ("boost th", "FR4"), ("boost the", "FR4"), ("the whip", "FR4"),
    ])
    def test_small_words(self, q, sku):
        shelf = catalogue(
            ("FR1", "Excès D'Amour", "A", "L"), ("FR2", "L’Argent", "B", "L"),
            ("FR3", "Here And Now", "C", "L"), ("FR4", "Boost The Whip", "D", "L"),
        )
        assert [r["sku"] for r in shelf.search(q, 20)] == [sku]

    def test_exact_number_before_longer_numbers(self):
        for q in ("abc01", "ABC 01", "abc-01"):
            assert skus(q) == ["ABC-01", "ABC 010"]

    def test_exact_label_after_numbers_that_start_the_same(self):
        assert set(skus("abc")) == {"ABC-01", "ABC 010", "ABC02.5", "9/X"}

    @pytest.mark.parametrize("q", [
        "qzx" + " a" * 48, "qzx" + " th" * 32, "qzx " + " ".join("bcdefghijklmopqrstuvwxyz") + " an",
        "\ufdfa" * 100,
    ], ids=["one letter", "one word", "alphabet", "sign that unfolds"])
    def test_work_for_one_text_has_a_limit(self, q, monkeypatch):
        """Two readings of the records at most, with ten words at most."""
        compared = []
        score = _Entry.score

        def counted(entry, folded, joined, words):
            compared.append(len(words))
            return score(entry, folded, joined, words)

        monkeypatch.setattr(_Entry, "score", counted)
        assert skus(q) == [] and SHELF.page(None, q, "new", 20, None)[0] == 0
        assert len(compared) <= 2 * 2 * len(SHELF) and max(compared) <= 10

    def test_long_title(self):
        title = "One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve"
        shelf = catalogue(("LONG2", title + " Thirteen", "A", "L"), ("LONG1", title, "B", "L"))
        assert [r["sku"] for r in shelf.search(title, 20)] == ["LONG1", "LONG2"], "exact title first"
        backwards = " ".join(reversed(title.split()))
        assert {r["sku"] for r in shelf.search(backwards, 20)} == {"LONG1", "LONG2"}

    def test_limit(self):
        many = catalogue(*((f"S{n}", "Same", "Same", "Same") for n in range(50)))
        assert len(many.search("same", 20)) == 20


class TestCloseTitles:
    """A title typed with a mistake, when nothing answers the text as written."""

    SHELF = catalogue(
        ("M1", "Mahogany", "A", "L"), ("M2", "Mahogany Sessions", "B", "L"),
        ("M3", "Deep Water", "C", "L"), ("M4", "Summer 2024", "D", "L"),
        ("M5", "Lanterns", "E", "Copper Sky"),
    )

    def found(self, q, shelf=None):
        return [r["sku"] for r in (shelf or self.SHELF).search(q, 20)]

    @pytest.mark.parametrize("q,expected", [
        ("mahagony", {"M1", "M2"}), ("MAHAGONY", {"M1", "M2"}), ("mahogny", {"M1", "M2"}),
        ("mahogany sesions", {"M2"}), ("sessions mahagony", {"M2"}), ("deep watr", {"M3"}),
        ("dpee water", set()), ("deep watre", {"M3"}), ("lantrens", {"M5"}),
    ])
    def test_close_title(self, q, expected):
        assert set(self.found(q)) == expected

    @pytest.mark.parametrize("q", [
        "dep", "wtare", "summer 2025", "2025", "mahagony zzzzzz", "coper sky", "mxhxgxny",
    ])
    def test_too_far_short_or_a_number(self, q):
        assert self.found(q) == []

    def test_closer_first_and_what_is_written_alone(self):
        shelf = catalogue(("NEW", "Mahogany", "A", "L"), ("OLD", "Mahagoni", "B", "L"))
        assert self.found("mahagony", shelf) == ["OLD", "NEW"]
        assert self.found("mahogany", shelf) == ["NEW"]

    def test_work_for_one_text_has_a_limit(self, monkeypatch):
        """Each of ten words at most is compared once at most with each title word."""
        compared = []
        distance = catalogue_module.distance_within

        def counted(a, b, limit):
            compared.append(len(a))
            return distance(a, b, limit)

        monkeypatch.setattr(catalogue_module, "distance_within", counted)
        words = " ".join(f"mahogan{letter}" for letter in "abcdefghijklmnopqrst")
        assert set(self.found(words)) == {"M1", "M2"}, "one mistake in each"
        title_words = 7  # mahogany, sessions, deep, water, summer, 2024, lanterns
        assert len(compared) == 10 * title_words
        compared.clear()
        assert self.found("m" * 90) == [] and self.found("\ufdfa" * 100) == []
        assert not compared, "no title has a word that long"


class TestGenreRanking:
    @staticmethod
    def names(q):
        ranked = sorted(GENRES, key=lambda g: -genre_score(q, g))
        return [g["name"] for g in ranked if genre_score(q, g) > 0]

    def test_deep_house(self):
        names = self.names("deep house")
        assert names[0] == "Deep House"
        assert names.index("Deep House") < names.index("House")

    @pytest.mark.parametrize("q,name", [
        ("Deep  HOUSE", "Deep House"), ("acid", "Acid"), ("trance", "Trance"),
        ("dub-techno", "Dub Techno"), ("dubtechno", "Dub Techno"), ("trip-hop", "Trip Hop"),
        ("drill and bass", "IDM"), ("uk garage", "UK Garage"),
        ("microhouse", "Minimal House"), ("musique concrete", "Musique Concrète"),
        ("ambiant", "Ambient"), ("r&b", "R&B"), ("electro", "Electro"),
    ])
    def test_first_answer(self, q, name):
        assert self.names(q)[0] == name

    def test_empty(self):
        assert self.names("  ") == []

    def test_work_for_one_text_has_a_limit(self, monkeypatch):
        """Some single signs stand for a whole sentence once folded."""
        compared = []
        monkeypatch.setattr(text, "_typo_score", lambda query, name: compared.append(len(query)) or 0)
        genre_score("\ufdfa" * 100, GENRES[0])
        assert max(compared) <= 100


def test_text_of_visitors_is_not_kept():
    """The size of the memory depends on the map, never on what people type."""
    assert not hasattr(fold, "cache_info")
    assert text._genre_query.cache_info().maxsize <= 100
    for n in range(300):
        SHELF.search(f"{n} \ufdfa", 20)
        genre_score(f"{n} \ufdfa", GENRES[0])
    assert text._genre_names.cache_info().currsize <= len(GENRES)


def test_fold():
    assert fold("Drum & Bass") == fold("drum AND bass") == fold("Drum'n'Bass".replace("'", " "))
    assert fold("L’Été") == "lete" and fold("The") == "the"


def style(name, records, genres, use="exact"):
    return {"slug": name.lower().replace(" ", "-"), "name": name, "records": records,
            "use": use, "genres": genres}


class TestGenreChoice:
    """The rules, on invented styles: the real file follows the map and will change."""

    # The rarest ones are the last ones of the alphabet.
    STYLES = [
        style("Amber", 900, ["amber"]), style("Jade", 50, ["jade"]),
        style("Opal", 30, ["milky", "fiery"]), style("Quartz", 20, ["quartz"]),
        style("Yellow Topaz", 50, ["topaz"]), style("Zinc", 5, ["zinc"]),
        style("Any Gem", 5000, ["amber"], "wide"), style("Big Ring", 1, [], "none"),
    ]

    @pytest.mark.parametrize("styles,genres", [
        ([], []), (["Big Ring"], []), (["Unheard Of"], []),
        (["Zinc"], ["zinc"]), (["ZINC", "zinc", "Unheard Of"], ["zinc"]),
        # The style with the fewest records first, three genres at most.
        (["Amber", "Quartz", "Zinc"], ["zinc", "quartz", "amber"]),
        (["Amber", "Jade", "Quartz", "Zinc"], ["zinc", "quartz", "jade"]),
        # As many records: the longer name.
        (["Jade", "Yellow Topaz"], ["topaz", "jade"]),
        # The genres of one style stay together, or leave their place to the next style.
        (["Amber", "Opal"], ["milky", "fiery", "amber"]),
        (["Amber", "Opal", "Quartz", "Zinc"], ["zinc", "quartz", "amber"]),
        # A wide style only when nothing else gives a place.
        (["Any Gem"], ["amber"]), (["Any Gem", "Big Ring"], ["amber"]), (["Any Gem", "Zinc"], ["zinc"]),
    ])
    def test_choice(self, styles, genres):
        assert StyleMap(self.STYLES).genres_of(styles) == genres

    def test_no_order_matters(self):
        chance = random.Random(1)
        names = [s["name"] for s in self.STYLES]
        for _ in range(300):
            styles = chance.sample(names, 5)
            expected = StyleMap(self.STYLES).genres_of(styles)
            mixed = StyleMap(chance.sample(self.STYLES, len(self.STYLES)))
            assert mixed.genres_of(chance.sample(styles, 5)) == expected


class TestGenresThatAgree:
    """A style that means two things, and a record with many styles: the neighbours on the map decide."""

    # An invented map: the stones of one colour are neighbours.
    COLOURS = {"ruby": "red", "garnet": "red", "coral": "red", "spinel": "red",
               "jade": "green", "emerald": "green", "topaz": "yellow"}
    STYLES = [
        style("Ruby", 900, ["ruby"]), style("Coral", 800, ["coral"]), style("Spinel", 700, ["spinel"]),
        style("Jade", 600, ["jade"]), style("Garnet", 500, ["garnet"]), style("Topaz", 5, ["topaz"]),
        style("Birthstone", 20, ["garnet", "emerald"]),
    ]

    @pytest.mark.parametrize("styles,genres", [
        # Alone, the style leads to both.
        (["Birthstone"], ["garnet", "emerald"]),
        (["Birthstone", "Ruby"], ["garnet", "ruby"]), (["Birthstone", "Jade"], ["emerald", "jade"]),
        (["Birthstone", "Topaz"], ["topaz"]),
        # Up to five genres the rarest style speaks first, whatever its place on the map.
        (["Ruby", "Coral", "Spinel", "Garnet", "Topaz"], ["topaz", "garnet", "spinel"]),
        # Beyond, one without a neighbour says the least.
        (["Ruby", "Coral", "Spinel", "Garnet", "Topaz", "Jade"], ["garnet", "spinel", "coral"]),
    ])
    def test_choice(self, styles, genres):
        near = StyleMap(self.STYLES, lambda a, b: self.COLOURS[a] == self.COLOURS[b])
        assert near.genres_of(styles) == near.genres_of(styles[::-1]) == genres

    def test_neighbours(self):
        """One genre, one region of the map, or a line from a region to another."""
        region = {slug: genre.family for slug, genre in map_data.current().genres.items()}
        lines = {frozenset(line) for line in map_data.current().links}
        pairs = [(a, b, region[a] == region[b], frozenset((a, b)) in lines) for a in region for b in region if a != b]
        for a, b, together, joined in pairs:
            assert neighbours(a, b) == (together or joined), (a, b)
        assert {(together, joined) for *_, together, joined in pairs} == {(x, y) for x in (0, 1) for y in (0, 1)}
        assert all(neighbours(slug, slug) for slug in region)


class TestStyleMap:
    STYLES = json.loads(MAP_FILE.read_text())["styles"]

    def test_shape(self):
        assert len(self.STYLES) == len({s["slug"] for s in self.STYLES}) == 396
        for s in self.STYLES:
            assert set(s) == {"slug", "name", "records", "use", "genres"}
            assert s["use"] in ("exact", "wide", "none") and type(s["records"]) is int
            assert len(s["genres"]) == len(set(s["genres"])) <= 3
            assert (s["use"] == "none") == (not s["genres"]), s["slug"]

    def test_every_genre_exists_on_the_map(self):
        assert {g for s in self.STYLES for g in s["genres"]} <= {g["slug"] for g in GENRES}

    def test_numbers_of_records(self):
        """Without them, the choice between two styles would fall back on their names."""
        assert sum(s["records"] > 0 for s in self.STYLES) > 200

    def test_two_spellings_of_a_style_agree(self):
        places = {}
        for s in self.STYLES:
            for name in (s["slug"], s["name"]):
                assert places.setdefault(compact(name), s["genres"]) == s["genres"], name

    # Places on the map of today.
    @pytest.mark.parametrize("styles,genres", [
        (["Deep House"], ["deephouse"]), (["deep-house"], ["deephouse"]),
        (["House"], ["house"]), (["Techno"], ["techno"]), (["House", "Techno"], ["techno", "house"]),
        (["Folk"], []), (["Big Band", "Jazz"], ["jazz"]), (["Latin Jazz", "Modal", "Soul-Jazz"], ["jazz"]),
        (["Chicago House"], ["chicagohouse"]), (["House", "Tech House"], ["techhouse", "house"]),
        (["Ambient", "Breakbeat", "Drum & Bass", "Jungle"], ["jungle", "drumandbass", "ambient"]),
        (["Acid", "Electro", "IDM", "Techno", "Trance"], ["trance", "idm", "acid"]),
        (["Minimal", "Minimal House"], ["microhouse", "minimal"]),
        (["Acid", "Deep House", "Dub Techno", "Minimal"], ["dubtechno", "acid", "minimal"]),
        (["Lovers Rock"], ["reggae"]), (["Kuduro"], ["kuduro"]), (["Hi NRG"], ["hinrg"]),
        # Hardcore is a kind of rave record or a kind of punk and of techno, Beatdown is slow house or metal.
        (["Drum & Bass", "Hardcore", "Jungle"], ["breakbeathardcore", "jungle", "drumandbass"]),
        (["Hardcore", "IDM", "Techno"], ["idm", "techno"]), (["Acid", "Beatdown", "Techno"], ["acid", "techno"]),
        # A kind of jazz, or "abstract", places a record that has nothing else.
        (["Bop"], ["jazz"]), (["Bop", "Deep Techno", "Minimal"], ["deeptechno", "minimal"]),
        (["Abstract", "Ambient", "Dub", "Dubstep", "UK Garage"], ["dubstep", "ukgarage", "dub"]),
        (["Ambient", "Experimental Techno"], ["techno", "ambient"]),
        # Two albums with many styles: Plastikman, "Musik", and Om Unit, "Acid Dub Studies".
        (["Acid", "Downtempo", "Experimental", "Minimal", "Minimal Techno", "Techno"],
         ["minimaltechno", "acid", "techno"]),
        (["Acid", "Bass", "Beats", "Dub", "Hip Hop", "Reggae", "Techno"], ["dub", "reggae", "hiphop"]),
    ])
    def test_record(self, styles, genres):
        assert genres_of(styles) == genres
