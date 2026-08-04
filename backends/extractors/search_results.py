"""
Extract product cards from ecommerce HTML.

Best-effort: selectors vary by site. Returns a list of dicts with
name / price / image / link / rating when present.
"""

from __future__ import annotations

import re
from typing import Any, Optional
from urllib.parse import urljoin

PRICE_RE = re.compile(
    r"(\d{1,5}(?:[.,]\d{2})?)\s*(?:€|EUR|euros?)?",
    re.IGNORECASE,
)

SITE_SELECTORS: dict[str, dict[str, str]] = {
    "boulanger": {
        "product_card": "article.product-list__item, li.product-list__item, div.product-list__product, article[data-product]",
        "name": "h2, h3, a.product-list__product-label, .product-list__product-label, [class*='product'] [class*='label']",
        "price": ".price, [class*='price'], [data-price]",
        "image": "img",
        "link": "a[href]",
    },
    "fnac": {
        "product_card": "div.Article-item, article.Article, li.Article-item",
        "name": "a.Article-title, h2, h3",
        "price": ".userPrice, .price, [class*='Price']",
        "image": "img",
        "link": "a[href]",
    },
    "default": {
        "product_card": (
            "[data-product], [data-product-id], article.product, "
            "li.product, div.product-card, div.product-item, "
            "[class*='product-card'], [class*='ProductCard']"
        ),
        "name": "h2, h3, a[class*='title'], a[class*='name'], [class*='product-title']",
        "price": "[class*='price'], [data-price], .price",
        "image": "img",
        "link": "a[href]",
    },
}


def _guess_site(site_type: str, base_url: str = "") -> str:
    blob = f"{site_type or ''} {base_url or ''}".lower()
    if "boulanger" in blob:
        return "boulanger"
    if "fnac" in blob:
        return "fnac"
    return "default"


def extract_price(text: Optional[str]) -> Optional[float]:
    if not text:
        return None
    match = PRICE_RE.search(str(text).replace("\xa0", " "))
    if not match:
        return None
    try:
        return float(match.group(1).replace(",", "."))
    except ValueError:
        return None


def extract_rating(item) -> Optional[float]:
    """Best-effort rating from aria / text / data attributes."""
    for attr in ("data-rating", "data-note", "aria-label"):
        raw = item.get(attr) if hasattr(item, "get") else None
        if not raw and hasattr(item, "attrs"):
            raw = item.attrs.get(attr)
        if raw:
            match = re.search(r"(\d(?:[.,]\d)?)", str(raw))
            if match:
                try:
                    return float(match.group(1).replace(",", "."))
                except ValueError:
                    pass
    text = item.get_text(" ", strip=True) if hasattr(item, "get_text") else ""
    match = re.search(r"(\d(?:[.,]\d)?)\s*/\s*5", text)
    if match:
        try:
            return float(match.group(1).replace(",", "."))
        except ValueError:
            return None
    return None


def _text(node) -> str:
    if node is None:
        return ""
    return node.get_text(" ", strip=True) if hasattr(node, "get_text") else str(node).strip()


def extract_products_from_page(
    page_html: str,
    site_type: str = "ecommerce",
    base_url: str = "",
    limit: int = 24,
) -> list[dict[str, Any]]:
    """
    Parse product cards from HTML.

    Returns [] when BeautifulSoup is unavailable or nothing matches —
    callers must treat empty as "no structured results", not an error.
    """
    if not page_html or not str(page_html).strip():
        return []

    try:
        from bs4 import BeautifulSoup
    except ImportError:
        return []

    soup = BeautifulSoup(page_html, "html.parser")
    key = _guess_site(site_type, base_url)
    selectors = SITE_SELECTORS.get(key) or SITE_SELECTORS["default"]

    cards = soup.select(selectors["product_card"])
    if not cards and key != "default":
        cards = soup.select(SITE_SELECTORS["default"]["product_card"])
        selectors = SITE_SELECTORS["default"]

    products: list[dict[str, Any]] = []
    for item in cards[: max(1, limit) * 2]:
        try:
            name_el = item.select_one(selectors["name"])
            name = _text(name_el)
            if not name:
                continue

            price_el = item.select_one(selectors["price"])
            price = extract_price(_text(price_el) or item.get("data-price"))

            img_el = item.select_one(selectors["image"])
            image = None
            if img_el is not None:
                image = img_el.get("src") or img_el.get("data-src") or img_el.get("data-lazy")
                if image and base_url:
                    image = urljoin(base_url, image)

            link_el = item.select_one(selectors["link"])
            link = link_el.get("href") if link_el is not None else None
            if link and base_url:
                link = urljoin(base_url, link)

            brand = None
            brand_el = item.select_one("[class*='brand'], [data-brand]")
            if brand_el is not None:
                brand = brand_el.get("data-brand") or _text(brand_el)

            products.append(
                {
                    "name": name[:240],
                    "price": price,
                    "image": image,
                    "link": link,
                    "rating": extract_rating(item),
                    "brand": brand,
                    "site": key if key != "default" else (site_type or None),
                }
            )
            if len(products) >= limit:
                break
        except Exception:  # noqa: BLE001 — one bad card must not abort the list
            continue

    return products
