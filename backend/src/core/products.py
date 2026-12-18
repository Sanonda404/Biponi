"""Product groups of the Biponi catalogue (migration 016).

The catalogue is the crops table: every listing, order, price and intelligence query joins it
by crop_id, so it keeps its name. Its category says what a product is; the product group is
derived from it and decides what a post of that product needs:

    crops  vegetable, fruit, grain, pulse, spice, other   (the original catalogue)
    fish   fish
    meat   meat          (no beef or other cattle meat: Biponi does not list it)
    eggs   egg

A new group (dairy, honey, ...) is a new category value, one entry in GROUPS and, if its
posts need extra facts, one entry in DETAIL_FIELDS: nothing else in the API changes.

listings.product_details holds those extra facts as a small JSON object. Only the keys of the
product's group are accepted; values are short choices or short text. Crops have none: their
harvest date is listings.harvest_date, which also holds the catch, slaughter or laying date
of the other groups.
"""

from __future__ import annotations

from typing import Literal

ProductGroup = Literal["crops", "fish", "meat", "eggs"]

CROP_CATEGORIES: tuple[str, ...] = ("vegetable", "fruit", "grain", "pulse", "spice", "other")

GROUPS: dict[str, tuple[str, ...]] = {
    "crops": CROP_CATEGORIES,
    "fish": ("fish",),
    "meat": ("meat",),
    "eggs": ("egg",),
}

# Units a post of the group may be sold in (listings.selling_unit allows kg and piece).
# Eggs are counted, never weighed.
UNITS: dict[str, tuple[str, ...]] = {
    "crops": ("kg", "piece"),
    "fish": ("kg", "piece"),
    "meat": ("kg", "piece"),
    "eggs": ("piece",),
}

MAX_DETAIL_TEXT = 120
TEXT = "text"
# Per group: key -> allowed values, or TEXT for short free text.
DETAIL_FIELDS: dict[str, dict[str, tuple[str, ...] | str]] = {
    "crops": {},
    "fish": {"storage": ("live", "fresh", "frozen"), "source": ("farmed", "wild"), "farming_method": TEXT},
    "meat": {"storage": ("live", "fresh", "frozen"), "packaging": TEXT},
    "eggs": {"packaging": TEXT},
}

E_UNIT = "This product cannot be sold in that unit."
E_DETAIL_KEY = "This detail does not apply to this product."
E_DETAIL_VALUE = "Choose one of the listed options."
E_DETAIL_TEXT = f"Keep each detail under {MAX_DETAIL_TEXT} characters."


def group_of(category: object) -> ProductGroup:
    """The product group of a catalogue category (an enum member or its value). Unknown or
    missing categories are crops, as every product was before migration 016."""
    value = getattr(category, "value", category)
    for group, categories in GROUPS.items():
        if value in categories:
            return group  # type: ignore[return-value]
    return "crops"


def categories_of(group: str) -> tuple[str, ...]:
    return GROUPS.get(group, ())


def check_unit(group: str, unit: object) -> None:
    value = getattr(unit, "value", unit)
    if value not in UNITS.get(group, ("kg", "piece")):
        raise ValueError(E_UNIT)


def clean_product_details(group: str, details: dict[str, object] | None) -> dict[str, str] | None:
    """The details to store (None when nothing is left). Raises ValueError with a message the
    farmer can act on for a key the group does not use or a value that is not allowed."""
    if not details:
        return None
    allowed = DETAIL_FIELDS.get(group, {})
    cleaned: dict[str, str] = {}
    for key, raw in details.items():
        if key not in allowed:
            raise ValueError(E_DETAIL_KEY)
        if raw is None:
            continue
        if not isinstance(raw, str):
            raise ValueError(E_DETAIL_VALUE)
        value = " ".join(raw.split())
        if not value:
            continue
        rule = allowed[key]
        if rule == TEXT:
            if len(value) > MAX_DETAIL_TEXT:
                raise ValueError(E_DETAIL_TEXT)
        elif value not in rule:
            raise ValueError(E_DETAIL_VALUE)
        cleaned[key] = value
    return cleaned or None
