"""
Optional site crawl hints for sparse DOM / new hostname.

Firecrawl map (if keyed) + Gemini summary. Never blocks > ~2s of wall intent —
callers should race with a timeout. No HTML/secrets returned to the client.
"""

from __future__ import annotations

import json
import re
from typing import Any, Optional
from urllib.parse import urlparse

import config

_HOST_CACHE: dict[str, dict[str, Any]] = {}

_HINT_SYSTEM = (
    "Tu résumes la structure d'un site e-commerce/annuaire pour un agent de "
    "navigation. Réponds UNIQUEMENT en JSON: "
    '{"notes":"...", "main_flows":["..."], "search_selectors_guess":["..."]}. '
    "Pas de secrets, pas de HTML, pas d'URLs personnelles."
)


def hostname_of(url: str) -> str:
    try:
        host = urlparse(url if "://" in url else f"https://{url}").hostname or ""
    except Exception:  # noqa: BLE001
        return ""
    return host.lower().removeprefix("www.")


def should_fetch_hints(
    *,
    element_count: int,
    page_url: str,
    force_new_site: bool = False,
) -> bool:
    host = hostname_of(page_url)
    if not host:
        return False
    if host in _HOST_CACHE:
        return False
    if force_new_site:
        return True
    return element_count <= 4


def _firecrawl_map(url: str, limit: int = 12) -> list[str]:
    getter = getattr(config, "get_firecrawl_api_key", None)
    key = getter() if callable(getter) else config.FIRECRAWL_API_KEY
    if not key:
        return []
    try:
        import httpx
    except ImportError:
        return []

    endpoint = "https://api.firecrawl.dev/v1/map"
    try:
        with httpx.Client(timeout=1.8) as client:
            res = client.post(
                endpoint,
                headers={"Authorization": f"Bearer {key}"},
                json={"url": url if "://" in url else f"https://{url}", "limit": limit},
            )
            if res.status_code >= 400:
                return []
            data = res.json() or {}
            links = data.get("links") or data.get("data") or []
            out = []
            for item in links:
                if isinstance(item, str):
                    out.append(item[:200])
                elif isinstance(item, dict) and item.get("url"):
                    out.append(str(item["url"])[:200])
                if len(out) >= limit:
                    break
            return out
    except Exception:  # noqa: BLE001
        return []


def _summarize_with_gemini(host: str, links: list[str], title: str = "") -> dict[str, Any]:
    import gemini_client

    if not gemini_client.gemini_configured():
        return {
            "notes": f"Site {host} — peu d'éléments interactifs visibles.",
            "main_flows": ["recherche"],
            "search_selectors_guess": ["input[type=search]", "search"],
        }

    link_blob = "\n".join(f"- {u}" for u in links[:12]) or "(aucune URL mappée)"
    user = (
        f"Hostname: {host}\nTitre page: {title or '?'}\n"
        f"URLs connues:\n{link_blob}\n"
        "Indique comment un utilisateur cherche un produit/service."
    )
    try:
        raw = gemini_client.complete_text(_HINT_SYSTEM, user, max_tokens=350)
    except Exception:  # noqa: BLE001
        return {
            "notes": f"Site {host}.",
            "main_flows": ["recherche"],
            "search_selectors_guess": ["search", "recherche"],
        }

    start = raw.find("{")
    end = raw.rfind("}")
    if start >= 0 and end > start:
        try:
            parsed = json.loads(raw[start : end + 1])
            if isinstance(parsed, dict):
                return {
                    "notes": str(parsed.get("notes") or "")[:400],
                    "main_flows": list(parsed.get("main_flows") or [])[:5],
                    "search_selectors_guess": list(
                        parsed.get("search_selectors_guess") or []
                    )[:5],
                }
        except json.JSONDecodeError:
            pass
    return {
        "notes": re.sub(r"\s+", " ", raw)[:400],
        "main_flows": ["recherche"],
        "search_selectors_guess": ["search"],
    }


def get_crawl_hints(
    page_url: str,
    *,
    title: str = "",
    element_count: int = 0,
    force_new_site: bool = False,
) -> Optional[dict[str, Any]]:
    """
    Return cached or freshly built hints for this hostname, or None.
    """
    if not should_fetch_hints(
        element_count=element_count,
        page_url=page_url,
        force_new_site=force_new_site,
    ):
        host = hostname_of(page_url)
        return _HOST_CACHE.get(host)

    host = hostname_of(page_url)
    if not host:
        return None

    base = page_url if "://" in page_url else f"https://{page_url}"
    links = _firecrawl_map(base)
    hints = _summarize_with_gemini(host, links, title=title)
    hints["host"] = host
    _HOST_CACHE[host] = hints
    return hints


def clear_cache_for_tests() -> None:
    _HOST_CACHE.clear()
