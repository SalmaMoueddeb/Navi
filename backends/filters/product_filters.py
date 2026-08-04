"""Filter and sort structured product lists (session results)."""

from __future__ import annotations

from typing import Any, Optional


def _price(product: dict) -> Optional[float]:
    value = product.get("price")
    if isinstance(value, (int, float)):
        return float(value)
    if value is None:
        return None
    try:
        cleaned = str(value).replace(",", ".").replace("€", "").strip()
        return float("".join(ch for ch in cleaned if ch.isdigit() or ch in ".-"))
    except ValueError:
        return None


def filter_by_price(
    products: list[dict[str, Any]],
    min_price: Optional[float] = None,
    max_price: Optional[float] = None,
) -> list[dict[str, Any]]:
    out = []
    for product in products or []:
        price = _price(product)
        if price is None:
            out.append(product)
            continue
        if min_price is not None and price < min_price:
            continue
        if max_price is not None and price > max_price:
            continue
        out.append(product)
    return out


def filter_by_brand(products: list[dict[str, Any]], brands: list[str]) -> list[dict[str, Any]]:
    wanted = [str(b).lower() for b in (brands or []) if b]
    if not wanted:
        return list(products or [])
    out = []
    for product in products or []:
        brand = str(product.get("brand") or "").lower()
        name = str(product.get("name") or "").lower()
        if any(b in brand or b in name for b in wanted):
            out.append(product)
    return out


def sort_by_price(products: list[dict[str, Any]], ascending: bool = True) -> list[dict[str, Any]]:
    def key(p: dict) -> float:
        price = _price(p)
        return price if price is not None else (float("inf") if ascending else float("-inf"))

    return sorted(products or [], key=key, reverse=not ascending)


def sort_by_rating(products: list[dict[str, Any]], ascending: bool = False) -> list[dict[str, Any]]:
    def key(p: dict) -> float:
        try:
            return float(p.get("rating") or 0)
        except (TypeError, ValueError):
            return 0.0

    return sorted(products or [], key=key, reverse=not ascending)


def apply_filters(
    results: list[dict[str, Any]],
    filters: Optional[dict[str, Any]] = None,
) -> list[dict[str, Any]]:
    """
    Apply a filter dict:
      min_price / max_price / brands / min_rating / sort
      sort in {price_asc, price_desc, rating_desc, rating_asc}
    """
    filters = filters or {}
    out = list(results or [])

    if filters.get("min_price") is not None or filters.get("max_price") is not None:
        out = filter_by_price(
            out,
            min_price=filters.get("min_price"),
            max_price=filters.get("max_price"),
        )
    if filters.get("brands"):
        out = filter_by_brand(out, filters["brands"])
    if filters.get("min_rating") is not None:
        min_rating = float(filters["min_rating"])
        out = [
            p
            for p in out
            if p.get("rating") is None or float(p.get("rating") or 0) >= min_rating
        ]

    sort = filters.get("sort")
    if sort == "price_asc":
        out = sort_by_price(out, ascending=True)
    elif sort == "price_desc":
        out = sort_by_price(out, ascending=False)
    elif sort == "rating_desc":
        out = sort_by_rating(out, ascending=False)
    elif sort == "rating_asc":
        out = sort_by_rating(out, ascending=True)

    return out
