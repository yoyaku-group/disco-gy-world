"""Pages that need neither JavaScript nor 3D: see README.md."""

import json
import re
from datetime import date, datetime
from pathlib import Path
from urllib.parse import quote, unquote

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from starlette.convertors import Convertor, register_url_convertor

from .. import settings
from ..map_data import GenreMap, french
from ..shop.catalogue import iso
from ..shop.config import DEFAULT_BASE_URL, own_mode
from ..shop.routes import get_shop
from ..shop.styles import MAP_FILE
from .markup import Safe, fill, first_sentences, from_markdown, json_ld, shorten
from .words import DELIVERY_EUROS, FRENCH, PHONE, SHIPPING, french_date, money

NAME = "Disco World"
PER_PAGE = 48
SOURCE = "https://github.com/yoyaku-group/disco-gy-world"
# "no-transform": nothing on the way may add a script or rewrite an address of these pages.
TEN_MINUTES = "public, max-age=600, no-transform"
ONE_MINUTE = "public, max-age=60, no-transform"  # one record: its price, or that it is sold
NO_STORE = "no-store, no-transform"
_HERE = Path(__file__).resolve().parent
PREVIEWS = _HERE / "previews"
_STYLE = Safe((_HERE / "style.css").read_text(encoding="utf-8"))

# The French around the French texts.
_FR = json.loads((_HERE / "frame.fr.json").read_text(encoding="utf-8"))

# Texts of texts/*.md, published word for word, and what search engines show of them.
_TEXTS = {
    path: ((_HERE / "texts" / f"{name}.md").read_text(encoding="utf-8").replace("{phone}", PHONE), description)
    for path, name, description in (
        ("/legal", "legal",
         "Who publishes and hosts Disco World, how buying a record works, and the terms of use."),
        ("/privacy", "privacy",
         "What Disco World knows about a visit, what stays on your device, and your rights."),
        ("/credits", "credits",
         "Where the genres, records, shops, pictures, sounds, fonts and code of Disco World come from."),
        ("/fr/legal", "legal.fr", _FR["descriptions"]["/fr/legal"]),
        ("/fr/privacy", "privacy.fr", _FR["descriptions"]["/fr/privacy"]),
    )
}
# Day of the last change to what the pages of the genres say, apart from the map itself (it has its own date).
GENRE_PAGES_DATE = "2027-01-02"
# The texts that exist in English and in French.
_TWINS = ("/legal", "/privacy")
_OTHER_TONGUE = {
    "en": {f"/fr{path}": "fr" for path in _TWINS},
    "fr": {path: "en" for path in _TWINS},
}

_TONGUES = {"en": "English", "fr": "Français"}


def _say(lang: str, english: str, **values) -> str:
    """A sentence of these pages, or a text of the map, in the language of the page. English when it has no French."""
    text = english
    if lang == "fr":
        text = _FR["said"].get(english) or french().get(english, english)
    return text.format(**values) if values else text


# What yoyaku.io says of itself on its contact page. The footer shows the same words.
STORE = {
    "@type": "MusicStore",
    "@id": f"{DEFAULT_BASE_URL}/#store",
    "name": "YOYAKU",
    "url": f"{DEFAULT_BASE_URL}/",
    "address": {
        "@type": "PostalAddress",
        "streetAddress": "14 boulevard de la Chapelle",
        "postalCode": "75018",
        "addressLocality": "Paris",
        "addressCountry": "FR",
    },
}

# States of the contract that are not a plain sale, in words.
_STATE_WORDS = {
    "reserve": "To reserve on yoyaku.io",
    "preorder": "Pre-order on yoyaku.io",
    "soon": "Coming soon, not out yet",
}


# ---------------------------------------------------------------------------
# What we know: the genres of the map, and the shop
# ---------------------------------------------------------------------------

_STYLES = json.loads(MAP_FILE.read_text(encoding="utf-8"))["styles"]
_world: GenreMap | None = None
_in_clear: dict = {}
_nearly: dict = {}
_named: dict = {}
_shelves: dict = {}


def init_pages(world: GenreMap) -> None:
    """Take the genres of the map."""
    global _world, _in_clear, _nearly, _named, _shelves
    _world = world
    genres = world.genres.values()
    # The style of the shop that has the name of a genre. Of two, the one with more records comes last: it wins.
    names = {genre.slug: _letters(genre.name) for genre in genres}
    _shelves = {
        slug: style for style in sorted(_STYLES, key=lambda s: s["records"]) if style["use"] == "exact"
        for slug in style["genres"] if names.get(slug) == _letters(style["name"])
    }
    # A slug may hold "%2f": the page also answers when the address was decoded on the way.
    _in_clear = {unquote(slug): slug for slug in world.genres}
    # Other spellings, and slugs of earlier maps. Those of today come last: they win.
    _nearly = {}
    for written, slug in (*world.moved.items(), *zip(world.genres, world.genres)):
        _nearly[unquote(written).casefold()] = _nearly[written.casefold()] = slug
    # The names as people write them, "dub-techno" or "Drum and Bass". Of two genres, the one whose own name it is.
    _named = {_letters(name): g.slug for g in genres for name in g.also}
    _named |= {_letters(name): g.slug for g in genres for name in (g.name, unquote(g.slug))}


def _genre_at(asked: str) -> tuple:
    """(genre, None), or (None, exact slug) when the address is old or written otherwise."""
    genre = _world.genres.get(_in_clear.get(asked, asked))
    if genre:
        return genre, None
    return None, _nearly.get(asked.rstrip("/").casefold()) or _named.get(_letters(asked) or None)


def _shop():
    """The shop, or None while the API starts."""
    try:
        return get_shop()
    except HTTPException:
        return None


def _selling(shop) -> bool:
    """Prices and stock are shown only when everyone may buy."""
    return shop is not None and shop.mode == "on"


def _silent(shop) -> bool:
    """The shop said "on", then nothing for too long: its records are named, nothing more.

    Its mode is forgotten at about the same time as the catalogue, so `shop.mode` alone
    cannot tell silence from "off".
    """
    return (shop is not None and shop.catalogue.stale
            and own_mode() == "on" and shop.catalogue.last_mode == "on")


def _listed(shop, genre: str | None = None) -> tuple:
    """(on sale now, to reserve or coming soon), newest first. Empty unless everyone may buy.

    When the shop is silent, all of them come first, without price or state.
    """
    silent = _silent(shop)
    if not silent and not _selling(shop):
        return [], []
    records = shop.catalogue.current.page(genre, None, "new", 10**6, None)[1]
    shown = shop.show(records)
    if silent:
        return [
            {**now, "state": "unavailable", "price": None} for read, now in zip(records, shown)
            if read["state"] in ("buy", *_STATE_WORDS) and now["state"] != "sold_out"
        ], []
    return (
        [r for r in shown if r["state"] == "buy"],
        [r for r in shown if r["state"] in _STATE_WORDS],
    )


def _shelf(shop, slug: str) -> str:
    """The page of the same genre on yoyaku.io, or "" when we know of nothing to buy there."""
    style = _shelves.get(slug)
    if shop is None or not style:
        return ""
    there = any(r["state"] == "buy" and style["name"] in r["styles"] for r in shop.catalogue.current.records)
    return DEFAULT_BASE_URL + f"/style/{style['slug']}/" if there else ""


# ---------------------------------------------------------------------------
# Addresses
# ---------------------------------------------------------------------------


_ROOT = {"en": "", "fr": "/fr"}  # before the addresses of each language


def _site() -> str:
    """Address of the site: link previews and search engines need it in full."""
    return settings.site_origin() or "https://disco.gy"


def _letters(name: str) -> str:
    return "".join(c for c in name.casefold() if c.isalnum())


def _path(kind: str, key: str, lang: str = "en") -> str:
    return f"{_ROOT[lang]}/{kind}/{quote(key, safe='')}"


def _map(genre: str | None = None, sku: str | None = None) -> str:
    query = [f"genre={quote(genre, safe='')}"] if genre else []
    query += [f"record={quote(sku, safe='')}"] if sku else []
    return "/?" + "&".join(query) if query else "/"


def preview_file(slug: str) -> str:
    return re.sub(r"[^a-z0-9-]", "_", slug) + ".png"


# ---------------------------------------------------------------------------
# The frame of every page
# ---------------------------------------------------------------------------

# What the frame says around a page, in its language. Links: (address, words, language of the page there).
_AROUND = {
    "en": {
        "crumbs": "Breadcrumb",
        "made": f"{NAME} is made by YOYAKU, record shop, 14 boulevard de la Chapelle, 75018 Paris.",
        "about": "About this site",
        "links": (
            ("/", "The map"), ("/genres", "All genres"), (f"{DEFAULT_BASE_URL}/", "yoyaku.io"),
            ("/legal", "Legal"), ("/fr/legal", "Mentions légales", "fr"),
            ("/privacy", "Privacy"), ("/fr/privacy", "Confidentialité", "fr"),
            ("/credits", "Credits"), ("/third-party-licenses.html", "Third-party licences"),
            (SOURCE, "Source code (AGPL-3.0)"),
        ),
    },
    "fr": {
        **_FR,
        "links": tuple((address, _FR["links"][name]) for address, name in (
            ("/", "map"), ("/fr/genres", "genres"), (f"{DEFAULT_BASE_URL}/fr/", "shop"),
            ("/fr/legal", "legal"), ("/fr/privacy", "privacy"), ("/credits", "credits"),
            ("/third-party-licenses.html", "licences"), (SOURCE, "source"),
        )),
    },
}

_FRAME = """<!doctype html>
<html lang="$lang">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>$title</title>
$head<meta name="theme-color" content="#fcfdfc">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<style>$style</style>
$data
</head>
<body>
<div class="w">
<header><nav class="top" aria-label="$crumbs">$trail</nav>$twin</header>
<main>
$body
</main>
<footer>
<p>$made</p>
<nav aria-label="$about">
$links</nav>
</footer>
</div>
</body>
</html>
"""


def _meta(attribute: str, name: str, content: object) -> Safe:
    return fill('<meta $a="$n" content="$c">\n', a=attribute, n=name, c=content)


def _map_image(alt: str = "The map of electronic music") -> dict:
    return {"url": f"{_site()}/social-preview.png", "width": 1200, "height": 630, "alt": alt}


def _link(address: str, words: str, tongue: str = "") -> Safe:
    said = fill(' hreflang="$t" lang="$t"', t=tongue) if tongue else ""
    return fill('<a href="$a"$s>$w</a>\n', a=address, s=said, w=words)


def _head(title: str, description: str, path: str, image: dict, card: str,
          canonical: str | None = None, indexed: bool = True) -> list:
    """Description, canonical address, and the tags read by link previews."""
    address = _site() + path
    head = [_meta("name", "description", description)]
    if not indexed:
        head.append(_meta("name", "robots", "noindex,follow"))
    head.append(fill('<link rel="canonical" href="$u">\n', u=canonical or address))
    tags = {
        "og:type": "website", "og:site_name": NAME, "og:title": title,
        "og:description": description, "og:url": address, "og:image": image["url"],
    }
    if image.get("width"):
        tags |= {"og:image:width": image["width"], "og:image:height": image["height"]}
    tags["og:image:alt"] = image["alt"]
    head += [_meta("property", k, v) for k, v in tags.items()]
    head += [_meta("name", k, v) for k, v in {
        "twitter:card": card, "twitter:title": title, "twitter:description": description,
        "twitter:image": image["url"], "twitter:image:alt": image["alt"],
    }.items()]
    return head


def _trail(steps: list) -> tuple:
    """Where we are: (visible links, the same for search engines). steps = (name, path)."""
    links = [fill('<a href="$p">$n</a>', p=p, n=n) for n, p in steps[:-1]]
    links.append(fill('<span aria-current="page">$n</span>', n=steps[-1][0]))
    return links, {
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": i, "name": n, "item": _site() + p}
            for i, (n, p) in enumerate(steps, 1)
        ],
    }


def _page(title: str, trail: list, body: object, head: object = "", data: list | None = None,
          status: int = 200, cache: str = TEN_MINUTES, headers: dict | None = None,
          lang: str = "en", twin: str = "") -> HTMLResponse:
    """`twin`: the address of the same page in the other language."""
    shop = _shop()
    covers = shop.settings.base_url if shop else DEFAULT_BASE_URL
    around = _AROUND[lang]
    text = fill(
        _FRAME, lang=lang, title=title, head=head, style=_STYLE, trail=trail, body=body,
        crumbs=around["crumbs"], made=around["made"], about=around["about"],
        links=[_link(*link) for link in around["links"]],
        twin=_link(twin, _TONGUES[_other(lang)], _other(lang)) if twin else "",
        data=json_ld({"@context": "https://schema.org", "@graph": data}) if data else "",
    )
    return HTMLResponse(text, status_code=status, headers={
        "Cache-Control": cache,
        # Nothing on these pages runs, so nothing is allowed to.
        "Content-Security-Policy": (
            f"default-src 'none'; img-src 'self' {covers}; style-src 'unsafe-inline'; "
            "font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'"
        ),
        **(headers or {}),
    })


def _other(lang: str) -> str:
    return "en" if lang == "fr" else "fr"


def _alternates(english: str) -> list:
    """For search engines: the same page in each language."""
    return [fill('<link rel="alternate" hreflang="$t" href="$u">\n', t=t, u=f"{_site()}{root}{english}")
            for t, root in _ROOT.items()]


def _moved(path: str) -> RedirectResponse:
    """The same page at its exact address. `path` is always one of ours."""
    return RedirectResponse(path, status_code=301, headers={"Cache-Control": TEN_MINUTES})


def _way_out(title: str, sentence: str, status: int = 404, lang: str = "en") -> HTMLResponse:
    """A page for what we do not have, with somewhere to go."""
    body = fill(
        '<h1>$t</h1><p class="text">$s</p><div class="do">'
        '<a class="btn main" href="$genres">$all</a>'
        '<a class="btn" href="/">$open</a>'
        '<a class="btn" href="$shop">$go</a></div>',
        t=_said(title, lang) if title in FRENCH else _say(lang, title),
        s=_said(sentence, lang) if sentence in FRENCH else _say(lang, sentence),
        genres=_ROOT[lang] + "/genres", all=_say(lang, "All genres"), open=_say(lang, "Open the map"),
        go=_said("Go to yoyaku.io", lang), shop=DEFAULT_BASE_URL + _ROOT[lang] + "/",
    )
    title = FRENCH.get(title) or _say(lang, title) if lang == "fr" else title
    return _page(
        f"{title} | {NAME}", _trail([(NAME, "/"), (title, "")])[0], body, lang=lang,
        head=_meta("name", "robots", "noindex"), status=status, cache=NO_STORE,
        headers={"Retry-After": "60"} if status == 503 else None,
    )


# ---------------------------------------------------------------------------
# Pieces
# ---------------------------------------------------------------------------


def _two(english: object, french: object) -> Safe:
    """A sentence of the purchase, then the same in French, in the same size."""
    return fill('$e <span class="fr" lang="fr">$f</span>', e=english, f=french)


def _said(english: str, lang: str = "en", **values) -> Safe | str:
    """A sentence of the purchase. An English page also says it in French; a French one needs no English."""
    french_words = FRENCH[english].format(**values)
    return french_words if lang == "fr" else _two(english.format(**values), french_words)


def _rates(lang: str) -> Safe:
    """The price line, with its link to the shipping rates."""
    french_line = _delivery(FRENCH[_PRICE_LINE], "fr")
    return french_line if lang == "fr" else _two(_delivery(_PRICE_LINE, "en"), french_line)


def _delivery(sentence: str, lang: str) -> Safe:
    """One language of the price line: the words in [brackets] lead to the shipping rates."""
    before, linked, after = re.split(r"[\[\]]", sentence)
    return fill(
        '$b<a href="$u"$t>$w</a>$a', b=before, u=SHIPPING[lang], a=after,
        t=Safe(' hreflang="fr"') if lang == "fr" else "",
        w=linked.format(delivery=money(DELIVERY_EUROS, "EUR", lang)),
    )


_TO_COME = "To reserve or coming soon"
_PRICE_LINE = "French VAT included. [Delivery from {delivery} in France]"


def _price(price: dict | None, lang: str = "en") -> str:
    return money(price["amount_minor"] / 100, price["currency"], lang) if price else ""


def _offer(record: dict, lang: str = "en") -> Safe | str:
    """Price, or why there is none to pay here."""
    words = _STATE_WORDS.get(record["state"])
    return _said(words, lang) if words else _price(record["price"], lang)


def _read_line(shop, lang: str = "en") -> Safe | str:
    """When the stock was read: a page may be minutes old in a browser."""
    read = iso(shop.catalogue.current.updated_at)
    sentence, time, day = "Stock read at {time} UTC on {date}. You pay on yoyaku.io.", read[11:16], read[:10]
    french_line = FRENCH[sentence].format(time=time, date=french_date(day))
    return french_line if lang == "fr" else _two(sentence.format(time=time, date=day), french_line)


def _cover(record: dict, size: str, pixels: int, lazy: bool) -> Safe:
    address = record["image"][size] or record["image"]["thumb"]
    if not address:
        return Safe('<span class="cover"></span>')
    return fill(
        '<img class="cover" src="$u" alt="" width="$p" height="$p"$lazy>',
        u=address, p=pixels, lazy=Safe(' loading="lazy"') if lazy else "",
    )


def _card(record: dict, lang: str) -> Safe:
    # The page of the record, not the map: these pages are also for people without 3D.
    return fill(
        '<li><a class="open" href="$page">$cover<b>$title</b><span>$artists</span>'
        '<span class="soft">$labels</span>$offer</a>'
        '<a class="shop" href="$url">$see</a></li>',
        page=_path("record", record["sku"]), cover=_cover(record, "thumb", 400, True),
        title=record["title"], artists=", ".join(record["artists"]),
        labels=", ".join(record["labels"]), url=record["url"], see=_said("See it on yoyaku.io", lang),
        offer=fill('<span class="price">$o</span>', o=_offer(record, lang)) if _offer(record, lang) else "",
    )


def _cards(records: list, lang: str) -> Safe:
    return fill('<ul class="recs">$c</ul>', c=[_card(r, lang) for r in records])


def _records(slug: str, records: list, page: int, shop, lang: str) -> Safe | str:
    if not records:
        return ""
    line = ""
    if shop.catalogue.stale:
        heading, note = _said("Records", lang), _said("Stock and prices are not confirmed at the moment.", lang)
    else:
        heading = _said("Records in stock ({n})", lang, n=len(records))
        note = _read_line(shop, lang)
        line = fill('<p class="soft note">$t</p>', t=_rates(lang))
    return fill(
        '<section id="records"><h2>$h</h2>$l<p class="soft note">$n</p>$cards$turns</section>',
        h=heading, l=line, n=note, cards=_cards(_part(records, page), lang),
        turns=_turns(_path("genre", slug, lang), "page", page, len(records), lang),
    )


def _to_come(slug: str, records: list, page: int, lang: str) -> Safe | str:
    """Those to reserve or coming soon."""
    if not records:
        return ""
    words, count = _TO_COME, len(records)
    return fill(
        '<section id="later"><h2>$h</h2>$cards$turns</section>',
        h=f"{FRENCH[words]} ({count})" if lang == "fr" else _two(f"{words} ({count})", f"{FRENCH[words]} ({count})"),
        cards=_cards(_part(records, page), lang),
        turns=_turns(_path("genre", slug, lang), "later", page, count, lang),
    )


def _part(records: list, page: int) -> list:
    return records[(page - 1) * PER_PAGE: page * PER_PAGE]


def _page_number(asked: str, records: list) -> int:
    """The page asked for, or 0 when the list has none such."""
    number = int(asked) if re.fullmatch("[1-9][0-9]{0,3}", asked) else 0
    return number if number <= max(1, -(-len(records) // PER_PAGE)) else 0


def _turns(path: str, name: str, page: int, count: int, lang: str) -> Safe | str:
    """The ways to the newer and the older part of a long list."""
    turns = []
    if page > 1:
        turns.append(fill('<a class="btn" href="$p">$w</a>', w=_said("Newer records", lang),
                          p=path if page == 2 else f"{path}?{name}={page - 1}"))
    if page * PER_PAGE < count:
        turns.append(fill('<a class="btn" href="$p">$w</a>', w=_said("Older records", lang),
                          p=f"{path}?{name}={page + 1}"))
    return fill('<nav class="do" aria-label="$a">$t</nav>', a=_say(lang, "More records"), t=turns) if turns else ""


def _to_know(slug: str, lang: str) -> Safe | str:
    """The records chosen for a genre. Not for sale here, so neither price nor cover."""
    chosen = _world.records[slug]
    if not chosen:
        return ""
    return fill(
        '<section id="know"><h2>$h</h2><p class="soft note">$s</p><ul class="know">$l</ul></section>',
        h=_say(lang, "Records to know"),
        s=_say(lang, "To hear them, open the map: it plays a YouTube video of each, when there is one."),
        l=[fill('<li><b>$a: $t</b><span class="soft">$o</span><span>$w</span></li>', a=r["artist"], t=r["title"],
                o=", ".join(str(v) for v in (r["label"], r["year"]) if v), w=_say(lang, r["why"])) for r in chosen],
    )


def _walks(slug: str, lang: str) -> list:
    """The walks that stop at a genre: what they say of it, the stop before and the next one."""
    return [fill(
        '<section><h2>$h</h2><div class="text"><p>$t</p></div><ul class="chips">$l</ul></section>',
        h=_say(lang, "Stop {i} of {n} on the walk “{walk}”", i=stop.number, n=stop.of, walk=_say(lang, stop.walk)),
        t=_say(lang, stop.note), l=[
            fill('<li><a href="$p"><span class="soft">$w</span> $n</a></li>', p=_path("genre", g.slug, lang), n=g.name, w=_say(lang, word))
            for word, g in (("Previous", stop.before), ("Next", stop.after)) if g],
    ) for stop in _world.stops.get(slug, [])]


def _reason(text: str, lang: str) -> str:
    """Why two genres are neighbours. The map says "Led to {genre}: " before a reason of its own."""
    name, _, reason = text.removeprefix("Led to ").partition(": ")
    if lang == "fr" and text.startswith("Led to ") and reason:
        return _say(lang, "Led to {name}: {reason}", name=name, reason=_say(lang, reason))
    return _say(lang, text)


def _summary(genre, lang: str) -> str:
    """For search results: our text, or the facts when there is no text."""
    text = _say(lang, genre.text)
    if not text.strip():
        near = ", ".join(g.name for g, _ in _world.near[genre.slug][:4])
        text = _say(lang, "{name} on the map of electronic music.", name=genre.name) + (
            _say(lang, " Period: {period}.", period=_say(lang, genre.period)) if genre.period else "") + (
            _say(lang, " Neighbours: {near}.", near=near) if near else "")
    return first_sentences(text)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

router = APIRouter(include_in_schema=False)
_ASK = ["GET", "HEAD"]


@router.api_route("/genre/{slug:path}/preview.png", methods=_ASK)
def genre_preview(slug: str):
    """The image of a shared genre, drawn once by make_images.py."""
    genre, exact = _genre_at(slug)
    if exact:
        return _moved(_path("genre", exact) + "/preview.png")
    if genre is None or not (PREVIEWS / preview_file(genre.slug)).is_file():
        raise HTTPException(status_code=404, detail="Genre not found")
    return FileResponse(
        PREVIEWS / preview_file(genre.slug), media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )


# `:path` so that any address under /genre/ gets a page, even a wrong one.
@router.api_route("/fr/genre/{slug:path}", methods=_ASK)
def french_genre_page(slug: str, page: str = Query("1"), later: str = Query("1")):
    return genre_page(slug, page, later, "fr")


@router.api_route("/genre/{slug:path}", methods=_ASK)
def english_genre_page(slug: str, page: str = Query("1"), later: str = Query("1")):
    return genre_page(slug, page, later, "en")


def genre_page(slug: str, page: str, later: str, lang: str) -> Response:
    genre, exact = _genre_at(slug)
    if exact:
        same = unquote(slug).rstrip("/").casefold() == unquote(exact).casefold()
        query = ""
        for name, asked in (("page", page), ("later", later)):
            if same and not query and asked != "1" and re.fullmatch("[1-9][0-9]{0,3}", asked):
                query = f"?{name}={asked}"
        return _moved(_path("genre", exact, lang) + query)
    if genre is None:
        return _way_out("This genre is not on the map", "The address may be old or incomplete.", lang=lang)

    shop, slug = _shop(), genre.slug
    records, coming = _listed(shop, slug)
    number, turn = _page_number(page, records), _page_number(later, coming)
    # One list goes on at a time.
    if not number or not turn or (number > 1 and turn > 1):
        return _way_out("There is no such page", "The list of records may be shorter now.", lang=lang)

    name, path, english = genre.name, _path("genre", slug, lang), _path("genre", slug)
    first = number == turn == 1
    query = "" if first else f"?page={number}" if number > 1 else f"?later={turn}"
    title = _say(lang, "{name} on the map of electronic music", name=name)
    if _world.records[slug]:
        title = _say(lang, "{name}: what it is and records to know", name=name)
    if number > 1:
        title = _say(lang, "{name}: more records, page {page}", name=name, page=number)
    if turn > 1:
        title = _say(lang, "{name}: To reserve or coming soon, page {page}", name=name, page=turn)
    trail, trail_data = _trail([(NAME, "/"), ("Genres", _ROOT[lang] + "/genres"), (name, path)])
    texts = [t for t in re.split(r"\n\s*\n", _say(lang, genre.text)) if t.strip()]
    shelf = _shelf(shop, slug)
    facts = {"Family": genre.family, "Period": _say(lang, genre.period), "Born in": _say(lang, genre.birthplace),
             # "deephouse" is Deep House as the search reads it, not another name.
             "Related names": ", ".join(a for a in genre.also if _letters(a) != _letters(name))}
    body = [
        fill('<h1 class="mark" style="--c:$c">$n</h1>', n=name, c=genre.colour),
        fill("<dl>$f</dl>", f=[fill("<dt>$k</dt><dd>$v</dd>", k=_say(lang, k), v=v) for k, v in facts.items() if v]),
        fill('<div class="do"><a class="btn main" href="$m">$o</a><a class="btn" href="$y">$t</a>$s</div>',
             m=_map(slug), o=_say(lang, "Open the map here"),
             y="/time.html?g=" + quote(slug, safe=""), t=_say(lang, "Through the years"),
             s=fill('<a class="btn" href="$u">$w</a>', u=shelf, w=_said("Records at YOYAKU", lang)) if shelf else ""),
        fill('<div class="text">$t</div>', t=[fill("<p>$t</p>", t=t) for t in texts])
        if texts and first else "",
        _to_know(slug, lang) if first else "",
        _records(slug, records, number, shop, lang) if turn == 1 else "",
        _to_come(slug, coming, turn, lang) if number == 1 else "",
        _walks(slug, lang) if first else "",
        fill('<section><h2>$h</h2><ul class="chips">$l</ul></section>', h=_say(lang, "Neighbours on the map"), l=[
            fill('<li><a href="$p">$n$w</a></li>', p=_path("genre", g.slug, lang), n=g.name,
                 w=fill(' <span class="soft">$w</span>', w=_reason(why, lang)) if why else "")
            for g, why in _world.near[slug]
        ]) if _world.near[slug] else "",
    ]
    summary = _summary(genre, lang) if first else f"{title}."
    image = _map_image(_FR["image"]) if lang == "fr" else _map_image()
    if (PREVIEWS / preview_file(slug)).is_file():
        image.update(url=f"{_site()}{english}/preview.png",
                     alt=_say(lang, "{name} on the map of electronic music", name=name))
    return _page(
        f"{title} | {NAME}", trail, body,
        _head(title, summary, path + query, image, "summary_large_image") + _alternates(english + query),
        [trail_data], lang=lang, twin=_path("genre", slug, _other(lang)) + query,
    )


@router.api_route("/genres/", methods=_ASK)
@router.api_route("/fr/genres/", methods=_ASK)
@router.api_route("/legal/", methods=_ASK)
@router.api_route("/privacy/", methods=_ASK)
@router.api_route("/credits/", methods=_ASK)
@router.api_route("/fr/legal/", methods=_ASK)
@router.api_route("/fr/privacy/", methods=_ASK)
def with_a_final_slash(request: Request):
    return _moved(request.scope["path"].rstrip("/"))


@router.api_route("/genres", methods=_ASK)
@router.api_route("/fr/genres", methods=_ASK)
def genres_page(request: Request):
    lang = "fr" if request.scope["path"].startswith("/fr/") else "en"
    shop = _shop()
    counts: dict = {}
    if _selling(shop) and not shop.catalogue.stale:
        for record in _listed(shop)[0]:
            for slug in record["genres"]:
                counts[slug] = counts.get(slug, 0) + 1

    def line(genre) -> Safe:
        n = counts.get(genre.slug)
        return fill(
            '<li><a href="$p"><b>$n</b><span>$e</span>$c</a></li>',
            p=_path("genre", genre.slug, lang), n=genre.name, e=_say(lang, genre.period),
            c=fill('<span class="n">$n</span>', n=_said("{n} in stock", lang, n=n)) if n else "",
        )

    title = _say(lang, "All genres of electronic music on the map")
    description = _say(lang, "Every genre on our map of electronic music, family by family, with its period.")
    trail, trail_data = _trail([(NAME, "/"), ("Genres", _ROOT[lang] + "/genres")])
    families = list(enumerate(_world.families, 1))
    body = fill(
        '<h1>$all</h1><p class="text">$d $read</p>'
        '<div class="do"><a class="btn main" href="/">$open</a><a class="btn" href="/time.html">$years</a></div>'
        '<nav aria-label="$groups"><ul class="chips">$chips</ul></nav>'
        '<section class="families">$families</section>',
        d=description, all=_say(lang, "All genres"), open=_say(lang, "Open the map"),
        years=_say(lang, "Through the years"), groups=_say(lang, "Families"),
        read=_say(lang, "Everything here can be read without the 3D map."),
        chips=[fill('<li><a href="#family-$i">$n</a></li>', i=i, n=f.name) for i, f in families],
        families=[
            fill('<div class="family" id="family-$i"><h2>$n</h2>$t<ul class="list">$g</ul></div>',
                 i=i, n=f.name, t=fill('<p class="soft">$t</p>', t=_say(lang, f.text)) if f.text else "",
                 g=[line(g) for g in f.genres])
            for i, f in families],
    )
    return _page(
        f"{title} | {NAME}", trail, body,
        _head(title, description, _ROOT[lang] + "/genres", _map_image(_FR["image"]) if lang == "fr" else _map_image(),
              "summary_large_image") + _alternates("/genres"),
        [trail_data, STORE], lang=lang, twin=_ROOT[_other(lang)] + "/genres",
    )


@router.api_route("/legal", methods=_ASK)
@router.api_route("/privacy", methods=_ASK)
@router.api_route("/credits", methods=_ASK)
@router.api_route("/fr/legal", methods=_ASK)
@router.api_route("/fr/privacy", methods=_ASK)
def text_page(request: Request):
    path = request.scope["path"]
    text, description = _TEXTS[path]
    lang = "fr" if path.startswith("/fr/") else "en"
    title = text.partition("\n")[0].removeprefix("# ")
    trail, trail_data = _trail([(NAME, "/"), (title, path)])
    image = _map_image(_FR["image"]) if lang == "fr" else _map_image()
    head = _head(title, description, path, image, "summary_large_image")
    english = path.removeprefix("/fr")
    if english in _TWINS:
        head += _alternates(english)
    return _page(
        f"{title} | {NAME}", trail,
        fill('<div class="text">$t</div>', t=from_markdown(text, _OTHER_TONGUE[lang])),
        head, [trail_data], lang=lang, twin=_ROOT[_other(lang)] + english if english in _TWINS else "",
    )


@router.api_route("/record/{sku:path}", methods=_ASK)
def record_page(sku: str):
    """A record to share. Its real page, for search engines, is the one on yoyaku.io."""
    shop = _shop()
    if shop is None or not len(shop.catalogue.current):
        # Starting, silent, not published or not configured: nothing is known of any record.
        return _way_out("We cannot show this record at the moment", "You may find it on yoyaku.io.",
                        503 if shop is None or shop.settings.enabled else 404)
    record = shop.catalogue.current.find(sku)
    if record is None:
        exact = sku.endswith("/") and shop.catalogue.current.find(sku.rstrip("/"))
        if exact:
            return _moved(_path("record", exact["sku"]))
        if shop.catalogue.stale:  # the shop is silent: it may hold this record today
            return _way_out("We cannot show this record at the moment", "You may find it on yoyaku.io.", 503)
        return _way_out(
            "This record is not in our list",
            "The list holds the records in stock. This one may have been sold." if _selling(shop)
            else "You may find it on yoyaku.io.")

    record = shop.show([record])[0]
    genres = [_world.genres[s] for s in record["genres"] if s in _world.genres]
    artists, labels = ", ".join(record["artists"]), ", ".join(record["labels"])
    title = f"{artists}: {record['title']}" if artists else record["title"]
    details = " · ".join(t for t in (labels, record["format"], record["sku"]) if t)
    offer = []
    if _selling(shop) and not shop.catalogue.stale:
        if record["state"] == "buy":
            sentence, price = "In stock, {price}, French VAT included", record["price"]
            offer = [
                fill('<p class="offer">$o</p>', o=_two(
                    sentence.format(price=_price(price)), FRENCH[sentence].format(price=_price(price, "fr")))),
                # "French VAT included" is said just above: the line goes on with the delivery.
                fill('<p class="soft">$d</p>', d=_two(*(
                    _delivery(s[s.index("["):], lang)
                    for lang, s in (("en", _PRICE_LINE), ("fr", FRENCH[_PRICE_LINE]))))),
                fill('<p class="soft">$a</p>',
                     a=_said("Other countries: taxes and delivery are settled at checkout.")),
            ]
        else:
            words = _STATE_WORDS.get(record["state"], "Not available right now")
            offer = [fill('<p class="offer">$o</p>', o=_said(words))]
        offer.append(fill('<p class="soft">$n</p>', n=_read_line(shop)))
    trail, _ = _trail([(NAME, "/"), ("Genres", "/genres"), (record["title"], "")])
    body = fill(
        '<div class="one">$cover<div><h1>$t</h1><p>$a</p><p class="soft">$d</p>$offer'
        '<div class="do"><a class="btn main" href="$url">$see</a>'
        '<a class="btn" href="$map">$on_map</a></div>$genres</div></div>',
        cover=_cover(record, "large", 600, False), t=record["title"], a=artists, d=details,
        offer=offer, see=_said("See it on yoyaku.io"), on_map=_said("See it on the map"),
        url=record["url"], map=_map(genres[0].slug if genres else None, record["sku"]),
        genres=fill('<ul class="chips">$l</ul>', l=[
            fill('<li><a href="$p">$n</a></li>', p=_path("genre", g.slug), n=g.name)
            for g in genres]) if genres else "",
    )
    cover = record["image"]["large"] or record["image"]["thumb"]
    image = {"url": cover, "alt": f"Cover of {title}"} if cover else _map_image()
    head = _head(
        title, shorten(f"{title}. {details}"), _path("record", record["sku"]), image,
        "summary" if cover else "summary_large_image", canonical=record["url"], indexed=False,
    )
    return _page(f"{shorten(title, 65 - len(f' | {NAME}'))} | {NAME}", trail, body, head, cache=ONE_MINUTE)


def _last_updated(path: str) -> str:
    """The day written on a text. The French one is corrected the same day."""
    day = re.search(r"(?m)^Last updated: (.+?)\s*$", _TEXTS[path][0])[1]
    return datetime.strptime(day, "%d %B %Y").date().isoformat()


@router.api_route("/sitemap.xml", methods=_ASK)
def sitemap():
    """Every page to index, with the day its content last changed."""
    changed = {slug: _world.date for slug in _world.genres}
    today = date.today().isoformat()
    on_sale, later = _listed(_shop())
    for record in (*on_sale, *later):
        for slug in record["genres"]:
            if slug in changed and record["added_at"] and record["added_at"] <= today:
                changed[slug] = max(changed[slug], record["added_at"])
    newest = max([_world.date, *changed.values()])
    pages = [("/", _world.date), ("/time.html", newest), ("/genres", newest), ("/fr/genres", newest)]
    pages += [(_path("genre", slug, lang), max(day, GENRE_PAGES_DATE)) for slug, day in changed.items() for lang in _ROOT]
    pages += [(path, _last_updated(english)) for english in _TWINS for path in (english, f"/fr{english}")]
    urls = [
        fill("<url><loc>$u</loc>$d</url>\n", u=_site() + p,
             d=fill("<lastmod>$d</lastmod>", d=day) if day else "")
        for p, day in pages
    ]
    text = fill('<?xml version="1.0" encoding="UTF-8"?>\n'
                '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n$u</urlset>\n', u=urls)
    return Response(text, media_type="application/xml", headers={"Cache-Control": "public, max-age=3600"})


class _PageName(Convertor):
    """The name of one of our pages in any capitals, with a final slash or not. ASCII letters only."""

    regex = "(?ai:credits|(?:fr/)?(?:genres|legal|privacy))/?"

    def convert(self, value: str) -> str:
        return value

    def to_string(self, value: str) -> str:
        return value


register_url_convertor("pagename", _PageName())


# Last: the exact addresses are answered above, so only other spellings come here.
@router.api_route("/{name:pagename}", methods=_ASK)
def written_otherwise(name: str):
    return _moved("/" + name.rstrip("/").lower())
