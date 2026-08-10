"""
Optional site crawl hints for sparse DOM / new hostname.

Firecrawl map (+ scrape if poor) + OpenRouter Flash summary.
Never blocks long — timeouts ~2s. No HTML/secrets to the client.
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
    return element_count <= 8


def _firecrawl_key() -> Optional[str]:
    getter = getattr(config, "get_firecrawl_api_key", None)
    key = getter() if callable(getter) else getattr(config, "FIRECRAWL_API_KEY", None)
    return key if key and str(key).strip() else None


def _firecrawl_map(url: str, limit: int = 12) -> list[str]:
    key = _firecrawl_key()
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


def _firecrawl_scrape_markdown(url: str, max_chars: int = 1200) -> str:
    """Short markdown excerpt when map is thin. Best-effort, never raises."""
    key = _firecrawl_key()
    if not key:
        return ""
    try:
        import httpx
    except ImportError:
        return ""
    endpoint = "https://api.firecrawl.dev/v1/scrape"
    try:
        with httpx.Client(timeout=2.0) as client:
            res = client.post(
                endpoint,
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "url": url if "://" in url else f"https://{url}",
                    "formats": ["markdown"],
                    "onlyMainContent": True,
                },
            )
            if res.status_code >= 400:
                return ""
            data = res.json() or {}
            body = data.get("data") or data
            md = ""
            if isinstance(body, dict):
                md = str(body.get("markdown") or body.get("content") or "")
            return re.sub(r"\s+", " ", md).strip()[:max_chars]
    except Exception:  # noqa: BLE001
        return ""


def _flag_interact() -> bool:
    raw = str(getattr(config, "FIRECRAWL_USE_INTERACT", "0") or "0").strip().lower()
    return raw in ("1", "true", "yes", "on")


def _parse_hint_json(raw: str, host: str) -> dict[str, Any]:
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
        "notes": re.sub(r"\s+", " ", raw)[:400] if raw else f"Site {host}.",
        "main_flows": ["recherche"],
        "search_selectors_guess": ["search"],
    }


def _summarize_hints(
    host: str,
    links: list[str],
    title: str = "",
    scrape_excerpt: str = "",
) -> dict[str, Any]:
    link_blob = "\n".join(f"- {u}" for u in links[:12]) or "(aucune URL mappée)"
    scrape_bit = (
        f"\nExtrait page:\n{scrape_excerpt[:800]}\n" if scrape_excerpt else ""
    )
    user = (
        f"Hostname: {host}\nTitre page: {title or '?'}\n"
        f"URLs connues:\n{link_blob}\n"
        f"{scrape_bit}"
        "Indique comment un utilisateur cherche un produit/service."
    )
    try:
        import openrouter_client

        if openrouter_client.openrouter_configured_for("agent8"):
            raw = openrouter_client.complete_text(
                _HINT_SYSTEM,
                user,
                max_tokens=350,
                agent="agent8",
                model=openrouter_client.openrouter_model_flash(),
            )
            return _parse_hint_json(raw, host)
    except Exception:  # noqa: BLE001
        pass

    return {
        "notes": f"Site {host} — peu d'éléments interactifs visibles.",
        "main_flows": ["recherche"],
        "search_selectors_guess": ["input[type=search]", "search"],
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
    scrape_excerpt = ""
    if len(links) < 3:
        scrape_excerpt = _firecrawl_scrape_markdown(base)
    # Interact gated — reserved for future sparse-DOM enrichment; off by default.
    if _flag_interact() and element_count == 0 and not scrape_excerpt:
        scrape_excerpt = _firecrawl_scrape_markdown(base)

    hints = _summarize_hints(host, links, title=title, scrape_excerpt=scrape_excerpt)
    hints["host"] = host
    # THE ONE ACTIONABLE THING A CRAWLER CAN GIVE THIS AGENT.
    #
    # Everything else here is orientation the planner reads as prose — it cannot
    # act on a crawl, because it acts through `data-navi-ref` stamps that only
    # exist in the user's own WebView. A search URL is different: it turns three
    # fragile actions (find the box, type, submit) into one `navigate`, and the
    # planner path builds the final string itself from `parameters`, so the
    # crawler never supplies a value the user did not say.
    #
    # The table wins when it knows the host — it needs no network and is checked
    # by hand. Discovery is for everywhere else, once per host, cached with the
    # rest of these hints.
    try:
        import search_urls

        template = search_urls.template_for(host) or search_urls.template_from_urls(
            links, host=host
        )
        if template:
            hints["search_url_template"] = template
    except Exception as exc:  # noqa: BLE001
        # Orientation must never be the reason a plan fails.
        print(f"[navi-agent] search_url_skip {type(exc).__name__}: {exc}")
    _HOST_CACHE[host] = hints
    return hints


def clear_cache_for_tests() -> None:
    _HOST_CACHE.clear()
