#!/usr/bin/env python3
"""Compare purchase.fr.json with the code that shows its sentences, in both directions.

    python3 scripts/check_purchase.py        (in packages/web, after npm ci)

1. Every English sentence of the file is in the code.
2. Every visible sentence of the code is in the file, or is listed below as staying in English.
3. No sentence of the file that has French is written straight into the page: it goes through t().
4. Every sentence of the file has its French.
5. The copy of the sentences that the API keeps for its plain pages says the same.
6. No sentence of the web app has its French only under pages.* or shop.*: t() leaves these out.
It reads the whole web app and the plain pages of the API at once: with a part of the code only,
direction 1 would report the rest as gone.
"""

import argparse
import ast
import json
import re
import subprocess
import sys
from pathlib import Path

VALUE = "\x01"  # stands for a value that the code fills in
EDGE = " .,:;“”\"\n"
WEB = Path(__file__).resolve().parents[1]
PAGES = WEB.parent / "api" / "pages"

# Sentences that the code puts together from pieces: the pieces to look for.
BUILT = {
    "price.vat_delivery": ["French VAT included", f"Delivery from {VALUE} in France"],
    "price.with_vat": ["French VAT included"],
    "pages.offer": [f"In stock, {VALUE}, {VALUE}", "French VAT included"],
    "basket.gone.one": ["One record", "has sold"],
    "basket.gone.many": ["records", "have sold"],
    "basket.unavailable.one": ["One record", "cannot be bought right now"],
    "basket.unavailable.many": ["records", "cannot be bought right now"],
    "basket.row_gone": ["not in your total"],
    "basket.left.one": [f"The other {VALUE} still here", "one is"],
    "basket.left.many": [f"The other {VALUE} still here", "are"],
    "basket.changed": [f"is now {VALUE}. It was {VALUE}. Nothing was sent yet"],
    "basket.changed.again": [f"is now {VALUE}. It was {VALUE}. Nothing was sent this time"],
    "buy.sent": [f"You left for yoyaku.io {VALUE}"],
    "buy.sent.day": [f"You left for yoyaku.io {VALUE}"],
    "basket.sent.some.one": ["You left for yoyaku.io with 1 record"],
    "basket.sent.some.many": [f"You left for yoyaku.io with {VALUE} records"],
    "basket.sent.ask.one": [f"Ordered there? Take {VALUE} out first"],
    "basket.sent.ask.many": [f"Ordered there? Take {VALUE} out first"],
    "basket.sent.take.one": [f"Take {VALUE} out"],
    "basket.sent.take.many": [f"Take {VALUE} out"],
    "basket.label.one": [f"Basket, {VALUE}", "record"],
    "basket.label.many": [f"Basket, {VALUE}", "record"],
    "basket.added.one": [f"In your basket, {VALUE}", "record"],
    "basket.added.many": [f"In your basket, {VALUE}", "record"],
    "basket.buy.one": [f"Buy {VALUE}", "1 record"],
    "basket.buy.many": [f"Buy {VALUE}", "records"],
    "youtube.hear.one": ["on YouTube, not sold here", "track"],
    "youtube.hear.many": ["on YouTube, not sold here", "track"],
    "youtube.ask.now_yes": ["Your choice now", "allowed"],
    "youtube.ask.now_no": ["Your choice now", "refused"],
    "youtube.play.label": ["Play on YouTube"],
    "state.position_silent": ["Record"],
    "list.of_genre": [f"{VALUE} in stock"],
    "list.see_all.label": [f"See all {VALUE}in {VALUE}"],
    "list.see_all.label_silent": [f"See all {VALUE}in {VALUE}"],
    "list.walk": [f"{VALUE} stops", f"{VALUE} with records in stock"],
    "map.no_hill": ["No hill for this record yet. The shop files it under"],
}

# Visible, and staying in English on purpose: only what concerns buying or the YouTube choice exists in French.
# A new sentence of the code belongs either here or in purchase.fr.json: that is the decision this check asks for.
ENGLISH = {
    "DiscoVision branding, credit and frame permissions": """DiscoVision 3D|Data provided by Discogs|· DiscoVision|autoplay; encrypted-media; fullscreen""",
    "world": """Disco World|Disco World: a map of electronic music|Put Disco World on your home screen
        |Explore genres, editions and the years that connect them|Discogs ↗|Bearer|Radio|Open in YOYAKU ↗""",
    "names": """Disco World: a map of electronic music|by YOYAKU|Various artists|© OpenStreetMap contributors
        |14 boulevard de la Chapelle|Paris|is made by YOYAKU, record shop, 14 boulevard de la Chapelle, 75018 Paris""",
    "links to the pages about the site": """About this site|Legal|Privacy|Credits|Mentions légales|Confidentialité|Français|English|Français / English
        |Source code|Source code (AGPL-3.0)|Third-party licences|The map|All genres|Breadcrumb|Sections
        |Who publishes and hosts Disco World, how buying a record works, and the terms of use
        |What Disco World knows about a visit, what stays on your device, and your rights
        |Where the genres, records, shops, pictures, sounds, fonts and code of Disco World come from""",
    "moving on the map and walks": """Skip the map|Nearby on the map|A sound of|a sound of|Where this record lives|The fullest hill today|Stop
        |Grew out of|Led to|Back|List|Walk|Kept|Close|Views|Genres|Cities|Planet|City|List of places|All places|All in|Start with Funk
        |Places|Places to start|Your walk|Where next?|See it as a list|Tap a place. Hear it|Tap a city. Hear it
        |Tap a land. Hear it|Pick a place. Hear it|The scenes behind the records, from Detroit to Tbilisi
        |The same genres, as lands on one planet|Start with|Start in|Record shops|Record shops near
        |Addresses, from OpenStreetMap|Website|on OpenStreetMap, closest first. Check the hours before you go
        |OpenStreetMap shows no record shop within|km of|The closest|are listed|This city is not on the map|The sounds of
        |Or stay here|End of this visit|See the whole walk|Start this walk|Share this walk|Walks|A shared walk
        |Tap a place on the map. Your walk keeps it here|This walk could not be read|Take me anywhere
        |Go there|Go there and listen|On the map|Back to|Next|Previous
        |Electronic music as a place. Made by YOYAKU, the record shop in Paris|The bright ones have the most to hear
        |Drawing the world…|The 3D world is coming back…|The 3D world stopped on this device|Start it again
        |See all genres without the map|The map in|The map today|Show all years|Zoom in|Zoom out|This text did not load|Birthplace
        |Related names""",
    "sound, sharing, kept records, search, keyboard": """Play|Tap to play|Pause|No excerpt to play|No video to play|Next record|Player|Close the player|Clear
        |open this record|Listening|Go on to the next record automatically|Share|Link copied|The link was not copied
        |Sleeve of|Keep this record on this device|Kept on this device. Tap to remove|Removed
        |Artist, record, label or genre|Searching…|Nothing is spelled “ ”. Closest matches
        |Nothing found for “ ”. Try an artist, a label or a genre
        |These are the first|records. One more word finds the others|Results for|Results|Artists|Labels|Keyboard
        |Use these keys|Genres, Cities, Planet|Arrows|On the map: move. On a record: previous, next|Zoom|Enter
        |Open the place in the middle of the map|Arrows move the map. Plus and minus zoom. Enter opens the place in the middle|Space|Play or pause|Esc|This list|This site|Loading…
        |That excerpt did not play. Next one|That excerpt did not play|This screen stopped working|A new version is ready|Reload|Leave
        |Shop preview is on for this device|Put Disco World on your home screen|About""",
    "the years (time.html)": """Browse through time|the first|are here|Nothing here in|Nothing to hear yet|One year back|One year on|Playing
        |Show more|The years did not load. Reload the page to try again|These records did not load|Year|Years|records, to
        |Catalogue data: Discogs monthly files (CC0). Not affiliated with Discogs""",
    "genres on the plain pages and their pictures": """A map of electronic music|The map of electronic music|On the map of electronic music
        |on the map of electronic music|Period|Neighbours|Neighbours on the map|Family|Families|Born in|Also called
        |what it is and records to know|Records to know
        |To hear them, open the map: it plays a YouTube video of each, when there is one
        |This genre is not on the map|The address may be old or incomplete|Open the map
        |Open the map here|All genres of electronic music on the map
        |Every genre on our map of electronic music, family by family, with its period
        |Everything here can be read without the 3D map|more records, page|Cover of|Genre not found""",
}

# Written straight into the page on purpose: the word of a control that stays in English there.
AS_IS = {"shell/Page.jsx": {"Close"}, "shell/Stop.jsx": {"Close"}, "panels/WalkPage.jsx": {"Map"}}

EXTRACT_JS = r"""
const { parse } = require(process.argv[1]), N = '\u0001', out = new Set(), straight = [];
const add = s => { // a sentence, or a piece of markup: its texts and the attributes that are read aloud
  s = s.replace(/(?:aria-label|placeholder|title|alt)="([^"]*)"/g, (_, v) => { out.add(v); return ''; });
  (/[<>]/.test(s) ? s.replace(/^[^<]*?>/, m => /["=]/.test(m) ? '|' : m).replace(/<[^>]*(>|$)/g, '|').split('|') : [s]).forEach(x => out.add(x));
};
// Never read by a person: class names and other hooks of the page, errors for developers, what is only compared.
const silent = n => n.type === 'ImportDeclaration'
  || (n.type === 'JSXAttribute' && /^(className|name|rel|data-.*)$/.test(n.name.name))
  || (n.type === 'NewExpression' && n.callee.name === 'Error')
  || (n.type === 'CallExpression' && n.callee.object?.name === 'console');
// Read or heard as it is written, without t(): text of the page, names read aloud, notices.
const written = n => {
  if (!n) return;
  if (n.type === 'StringLiteral' || n.type === 'JSXText') straight.push([n.value.replace(/\s+/g, ' ').trim(), n.loc.start.line]);
  if (n.type === 'ConditionalExpression') [n.consequent, n.alternate].forEach(written);
  if (n.type === 'LogicalExpression') [n.left, n.right].forEach(written);
  if (n.type === 'JSXExpressionContainer') written(n.expression);
};
const walk = n => {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) return n.forEach(walk);
  if (silent(n)) return;
  if (n.type === 'JSXElement' || n.type === 'JSXFragment') n.children.forEach(written);
  if (n.type === 'JSXAttribute' && /^(aria-label|title|alt|placeholder)$/.test(n.name.name)) written(n.value);
  if (n.type === 'CallExpression' && /^(announce|note)$/.test(n.callee.name)) n.arguments.forEach(written);
  if (n.type === 'BinaryExpression' && /^[=!]==?$/.test(n.operator))
    return [n.left, n.right].forEach(side => side.type === 'StringLiteral' || walk(side));
  if (n.type === 'StringLiteral' || n.type === 'JSXText') add(n.value.replace(/\s+/g, ' '));
  if (n.type === 'TemplateLiteral') add(n.quasis.map(q => q.value.cooked).join(N));
  for (const k in n) if (k !== 'loc' && k !== 'extra') walk(n[k]);
};
walk(parse(require('fs').readFileSync(process.argv[2], 'utf8'), { sourceType: 'unambiguous', plugins: ['jsx'] }).program);
console.log(JSON.stringify({ all: [...out], straight }));
"""


def from_js(path: Path, parser: str) -> tuple:
    """Every piece of text of a file, and [text, line] of those written straight into the page."""
    done = subprocess.run(["node", "-e", EXTRACT_JS, parser, str(path)], capture_output=True, text=True, check=True)
    found = json.loads(done.stdout)
    return found["all"], found["straight"]


def from_python(path: Path) -> list:
    tree, texts = ast.parse(path.read_text(encoding="utf-8")), []
    skipped = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Expr)}  # docstrings
    for call in ast.walk(tree):  # the names of the fields written inside a picture file
        if isinstance(call, ast.Call) and getattr(call.func, "attr", "") == "add_itxt":
            skipped |= {id(a) for a in call.args}
    for node in ast.walk(tree):
        if isinstance(node, ast.JoinedStr):
            texts.append("".join(p.value if isinstance(p, ast.Constant) else VALUE for p in node.values))
            skipped |= {id(p) for p in node.values}
    texts += [n.value for n in ast.walk(tree)
              if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in skipped]
    pieces = []
    for text in texts:
        text = re.sub(r"\$[a-z]+", VALUE, text)
        pieces += re.findall(r'(?:aria-label|alt|title)="([^"]*)"', text)
        pieces += re.split(r"<[^>]*(?:>|$)", text) if "<" in text else [text]
    return pieces


def forms(text: str) -> set:
    """The text without what surrounds it: signs, and values at either end."""
    text = re.sub(r"\s+", " ", text).strip(EDGE)
    return {text, text.lstrip(VALUE + EDGE), text.rstrip(VALUE + EDGE), text.strip(VALUE + EDGE)} - {""}


def visible(piece: str) -> bool:
    """Words for people, not the names, addresses and selectors that code is made of."""
    if not re.search(r"[A-Za-z]{2}", piece) or re.search(r"https?:|[{}=\[\]\\<>#]|\w\(|::|\.[a-z]+ \.|^[.@/]|--", piece):
        return False
    words = piece.replace(VALUE, " ").strip(EDGE)
    if re.search(r"-src '|no-transform", words) or re.fullmatch(r"[A-Z][a-z]+(-[A-Z][a-z]+)+|[A-Z]+_[A-Z]+|Escape", words):
        return False  # headers, settings, keys
    if re.fullmatch(r"[MmLlHhVvCcSsQqAaZz\d .,-]+", words) or re.fullmatch(r"[A-Z]+|[A-Z][a-z]+[A-Z]\w*", words):
        return False  # drawings, names of keys and of types
    if re.fullmatch(r"\(.*\)", words) or re.search(r'px "|sans-serif|\.(ttf|woff2)$', piece) or re.fullmatch(r"[A-Z]+(_[a-z]+)+", words):
        return False  # media queries, fonts, names of browser extensions
    return " " in words or words[:1].isupper()


def main() -> int:
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--parser", type=Path, default=WEB / "node_modules/@babel/parser", help="folder of @babel/parser")
    args.add_argument("--json", type=Path, default=WEB / "src/lib/purchase.fr.json")
    args.add_argument("code", type=Path, nargs="*", help="sources to read instead of the web app and the plain pages")
    args = args.parse_args()
    code = args.code or sorted(
        p for p in (WEB / "src").rglob("*.js*")
        if p.suffix in (".js", ".jsx") and "__tests__" not in p.parts and p.name != "test-setup.js"
    ) + sorted(PAGES.glob("*.py"))

    pieces, straight, app = [], [], set()
    for path in code:
        if path.suffix == ".py":
            pieces += from_python(path)
            continue
        found, written = from_js(path, str(Path(args.parser).resolve()))
        pieces += found
        app |= {text.strip() for text in found}
        short = f"{path.parent.name}/{path.name}"
        straight += [(short, line, text) for text, line in written if text not in AS_IS.get(short, ())]
    pieces = [re.sub(r"\{\w+\}", VALUE, p) for p in pieces]  # t("... {time}.", { time }) counts like `... ${time}.`
    in_code = set().union(*(forms(p) for p in pieces))
    every = json.loads(args.json.read_text(encoding="utf-8"))["sentences"]
    sentences = [s for s in every if {"design", "pages"} & set(s["source"])]
    translated = {re.sub(r"[\[\]]", "", s["en"]) for s in every
                  if not s["id"].startswith(("pages.", "shop.")) and s["en"] != s["fr"]}
    own = {s["en"] for s in every if not s["id"].startswith(("pages.", "shop."))}
    unheard = [(s["id"], s["en"]) for s in every if s["en"] in app - own]
    as_is = sorted((name, line, text) for name, line, text in straight if text in translated)

    gone, known, english_used = [], set(), set()
    for s in sentences:
        whole = re.sub(r"\{\w+\}", VALUE, s["en"])
        core = whole.strip(VALUE + EDGE)
        known |= set().union(*(forms(w) for w in [whole, *BUILT.get(s["id"], [])]))
        if whole.strip(EDGE) in in_code or " " in core and core in in_code:
            continue
        wanted = BUILT.get(s["id"]) or [whole]
        known |= set().union(*(forms(w) for w in wanted))
        gone += [(s["id"], s["en"]) for w in wanted if w.strip(EDGE) not in in_code]
    english = {t.strip() for group in ENGLISH.values() for t in group.replace("\n", " ").split("|")}
    missing = []
    for piece in sorted({p.strip() for p in pieces if visible(p)}):
        stay = {e for e in english if e in {re.sub(rf" *{VALUE} *", " ", f).strip(" .,:“”") for f in forms(piece)}
                or piece.strip(" .,:“”" + VALUE).split(f" {VALUE}")[0].strip(" .,:“”") == e}
        english_used |= stay
        if not forms(piece) & known and not stay:
            missing.append(piece.replace(VALUE, "{}"))

    ours = {s["id"]: s for s in json.loads(args.json.read_text(encoding="utf-8"))["sentences"]}
    bare = [s["id"] for s in every if not s.get("fr", "").strip()]
    apart = [s["id"] for s in json.loads((PAGES / "purchase.fr.json").read_text(encoding="utf-8"))
             if (s["en"], s["fr"]) != (ours.get(s["id"], {}).get("en"), ours.get(s["id"], {}).get("fr"))]

    for name, line, text in as_is:
        print(f"NOT TRANSLATED   {name}:{line}: “{text}” has French: show it through t()")
    for name in bare:
        print(f"NO FRENCH        {name}")
    for name, en in unheard:
        print(f"NOT SHOWN        {name}: “{en}” is in the web app, where t() leaves this id out")
    for name in apart:
        print(f"NOT THE SAME     {name}: api/pages/purchase.fr.json differs from the web copy")
    for name, en in sorted(set(gone)):
        print(f"NOT IN THE CODE  {name}: {en}")
    for text in missing:
        print(f"NOT IN THE FILE  {text}")
    print(f"{len(sentences) - len({n for n, _ in gone})} of {len(sentences)} sentences found in the code, "
          f"{len(missing)} visible sentence(s) without a decision.")
    return 1 if gone or missing or apart or as_is or bare or unheard else 0


if __name__ == "__main__":
    sys.exit(main())
