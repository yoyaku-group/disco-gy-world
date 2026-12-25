"""Text comparison shared by the record search and the genre search."""

import re
import unicodedata
from functools import lru_cache

# Letters that Unicode does not split into a base letter and an accent.
_LETTERS = str.maketrans(
    {"ø": "o", "æ": "ae", "œ": "oe", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "ı": "i"}
)
_APOSTROPHES = re.compile("['’‘`´ʼ]")
# "D&B", "dnb" and "D'n'B", once folded.
_DRUM_AND_BASS = re.compile(r"\b(?:d b|dnb)\b")
_NOT_WORD = re.compile(r"[\W_]+")
# Words that people add or leave out: "The Persuader", "Drum & Bass", "Drum n Bass".
OPTIONAL = ("the", "and", "n")


# Not cached: visitors choose the text, so a cache here would hold what they send.
def fold(text: str) -> str:
    """Lower case, no accents, no punctuation, no optional words.

    "Drum & Bass", "drum and bass" and "Drum'n'Bass" compare equal once spaces
    are ignored too (see compact); "The The" and "!!!" keep something to search.
    """
    base = unicodedata.normalize("NFKD", text.casefold().translate(_LETTERS))
    base = "".join(c for c in base if not unicodedata.combining(c))
    words = _NOT_WORD.sub(" ", _APOSTROPHES.sub("", base)).split()
    kept = [w for w in words if w not in OPTIONAL] or words
    return " ".join(kept) or text.strip().casefold()


def fold_apart(text: str) -> str:
    """fold() with a space for each apostrophe: "L'Amour" is also found by "amour"."""
    return fold(_APOSTROPHES.sub(" ", text))


def compact(text: str) -> str:
    """fold() without spaces: "ABC-01", "abc 01" and "ABC01" are the same."""
    return fold(text).replace(" ", "")


def _has_words(query: str, text: str) -> bool:
    return f" {query} " in f" {text} "


def _inside(query: str, text: str) -> bool:
    """Part of the text. Up to 3 letters, only from the start of a word."""
    return query in text if len(query) > 3 else f" {query}" in f" {text}"


def _part_score(query: str, text: str, exact: float, start: float, inside: float) -> float:
    """Score of one name: exact, then starts with, then contains (whole words)."""
    if query == text:
        return exact
    share = len(query) / max(len(text), 1)
    if text.startswith(query + " "):
        return start + share * 4
    if _has_words(query, text):
        return inside + share * 4
    if _inside(query, text):
        return 40 + share * 5
    return 0.0


def _typo_score(query: str, text: str) -> float:
    """Shared groups of 3 letters, for typing mistakes, close lengths first. Under 40."""
    if len(query) < 4:
        return 0.0
    q = {query[i:i + 3] for i in range(len(query) - 2)}
    t = {text[i:i + 3] for i in range(len(text) - 2)}
    overlap = len(q & t) / len(q)
    if overlap <= 0.3:
        return 0.0
    closeness = min(len(query), len(text)) / max(len(query), len(text))
    return overlap * 35 + closeness * 4


def distance_within(a: str, b: str, limit: int) -> int | None:
    """Letters added, lost, changed or swapped with the next one to go from a to b.
    None above the limit."""
    if abs(len(a) - len(b)) > limit or len(set(a) - set(b)) > limit or len(set(b) - set(a)) > limit:
        return None  # cheap, and enough for most words
    before, previous = [], list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        row = [i]
        for j, y in enumerate(b, 1):
            cost = min(previous[j] + 1, row[-1] + 1, previous[j - 1] + (x != y))
            if i > 1 and j > 1 and x == b[j - 2] and a[i - 2] == y:
                cost = min(cost, before[j - 2] + 1)
            row.append(cost)
        before, previous = previous, row
    return previous[-1] if previous[-1] <= limit else None


def _fold_genre(text: str) -> str:
    return _DRUM_AND_BASS.sub("drum bass", fold(text))


@lru_cache(maxsize=1024)
def _genre_names(name: str, scene: str, aka: str) -> tuple:
    """(name, scene, other names) ready to compare. One line per genre of the map."""
    return _fold_genre(name), _fold_genre(scene), [_fold_genre(a) for a in aka.split(",") if a.strip()]


# Asked once per genre for the same query, hence this very small memory. Cut after
# folding too: some single signs stand for a whole sentence.
@lru_cache(maxsize=32)
def _genre_query(query: str) -> str:
    return _fold_genre(query)[:100]


def genre_matches(query: str, genre: dict) -> bool:
    """True if the query is written somewhere in the names or the scene of a genre."""
    q = _genre_query(query)
    name, scene, others = _names_of(genre)
    return bool(q) and _inside(q, " ".join([name, scene, *others]))


def _names_of(genre: dict) -> tuple:
    return _genre_names(genre["name"], genre.get("scene") or "", genre.get("aka") or "")


def genre_score(query: str, genre: dict) -> float:
    """How well a genre of the map answers a query, 0 to 100.

    The genre's own name counts more than its other names, which count more than
    its scene: "deep house" gives US Deep House before the genres that only
    belong to the scene "Garage/Deep House".
    """
    q = _genre_query(query)
    if not q:
        return 0.0
    name, scene, others = _names_of(genre)
    return max(
        0.0,
        _part_score(q, name, 100, 80, 75),
        max((_part_score(q, a, 90, 60, 55) for a in others), default=0.0),
        _part_score(q, scene, 70, 52, 50),
        _typo_score(q, name),
        max((_typo_score(q, a) - 1 for a in others), default=0.0),
        _typo_score(q, scene) - 2,
    )
