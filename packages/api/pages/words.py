"""What is written once: the sentences of the purchase in two languages, and the facts to read again on release day."""

import json
from pathlib import Path

DELIVERY_EUROS = 4.50  # lowest delivery price in France
SHIPPING = {"en": "https://yoyaku.io/shipping-rates/", "fr": "https://yoyaku.io/fr/shipping-rates/"}
PHONE = "+33 9 54 67 64 15"

# Sentences of the pages that exist in French, by their English form (purchase.fr.json).
FRENCH = {s["en"]: s["fr"] for s in json.loads(
    (Path(__file__).resolve().parent / "purchase.fr.json").read_text(encoding="utf-8"))}
_MONTHS = ("janvier", "février", "mars", "avril", "mai", "juin",
           "juillet", "août", "septembre", "octobre", "novembre", "décembre")


def money(amount: float, currency: str, lang: str) -> str:
    """12.9 -> "€12.90" or "12,90 €" (no-break spaces)."""
    if lang == "fr":
        number = f"{amount:,.2f}".replace(",", "\u00a0").replace(".", ",")
        return f"{number}\u00a0{'€' if currency == 'EUR' else currency}"
    return f"€{amount:.2f}" if currency == "EUR" else f"{amount:.2f} {currency}"


def french_date(day: str) -> str:
    """"2026-12-25" -> "25 décembre 2026"."""
    year, month, number = day.split("-")
    return f"{int(number)} {_MONTHS[int(month) - 1]} {year}"
