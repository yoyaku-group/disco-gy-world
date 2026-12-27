"""Building HTML where nothing can be forgotten: every value is escaped."""

import html
import json
import re
from string import Template

# Characters that HTML forbids: control characters, halves of a pair, non-characters.
_FORBIDDEN = re.compile(
    "[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\ufdd0-\ufdef\ufffe\uffff]"
)


class Safe(str):
    """Markup made by this package. Any other text is escaped."""


def fill(template: str, **values) -> Safe:
    """`template` with its $names replaced. Text is escaped, Safe is kept, a list is joined."""
    return Safe(Template(template).substitute({k: _markup(v) for k, v in values.items()}))


def _markup(value: object) -> str:
    if isinstance(value, Safe):
        return value
    if isinstance(value, (list, tuple)):
        return "".join(_markup(v) for v in value)
    return "" if value is None else html.escape(_FORBIDDEN.sub("", str(value)))


def from_markdown(text: str, tongues: dict | None = None) -> Safe:
    """The signs our own texts use: #, ##, "- ", **, ` and [links](address). The rest is only text.

    `tongues` = {address: language} of the links that lead to a page in the other language,
    with words in that language.
    """
    def link(found: re.Match) -> str:
        words, address = found.groups()
        tongue = (tongues or {}).get(address)
        said = f' hreflang="{tongue}" lang="{tongue}"' if tongue else ""
        return f'<a href="{address}"{said}>{words}</a>'

    def line(words: str) -> str:
        words = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", _markup(words))
        words = re.sub("`(.+?)`", r"<code>\1</code>", words)
        return re.sub(r"\[([^\]]+)\]\(((?:https://|mailto:|/)[^\s()]+)\)", link, words)

    def block(words: str) -> str:
        if words.startswith("- "):
            items = "\n".join(f"<li>{line(item[2:])}</li>" for item in words.splitlines())
            return f"<ul>\n{items}\n</ul>"
        signs = len(words) - len(words.lstrip("#"))
        return f"<h{signs}>{line(words[signs + 1:])}</h{signs}>" if signs else f"<p>{line(words)}</p>"

    return Safe("\n".join(block(words) for words in re.split(r"\n{2,}", text.strip())))


def json_ld(data: dict) -> Safe:
    # "<" is the only character that could end the script element.
    text = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    return Safe(f'<script type="application/ld+json">{_FORBIDDEN.sub("", text)}</script>')


def shorten(text: str, limit: int = 155) -> str:
    """The text on one line, cut between two words."""
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    return text[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:.-") + "…"


def first_sentences(text: str, limit: int = 155) -> str:
    """The whole sentences that fit. When they say little, the text cut between two words."""
    text = " ".join(text.split())
    # Three letters before the full stop: "St." and "Dr." end no sentence.
    ends = [m.end() for m in re.finditer(r"(?<=\w{3})[.!?](?= )", text[:limit + 1])]
    if len(text) <= limit or not ends or ends[-1] < 90:
        return shorten(text, limit)
    return text[:ends[-1]]
