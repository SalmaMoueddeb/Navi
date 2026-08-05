"""
Adaptation agent — Groq-backed page_adaptation enrichment.

Chrome tokens stay rule-based in adaptation.derive_adaptation.
When a page extract is available (optional), Groq fills page_adaptation JSON
with safety-gated hide selectors. Mistral is the fallback.
"""

from __future__ import annotations

import json
import re
from typing import Any, Optional

# Never hide these (port of extension AUI_FORBIDDEN_HIDE spirit).
AUI_FORBIDDEN_HIDE = frozenset(
    {"body", "html", "main", "article", "h1", "h2", "p", "button", "a", "input", "form"}
)
_BAD_SELECTOR = re.compile(r"[{}<>;]|^\s*$")


def is_safe_hide_selector(selector: str) -> bool:
    text = (selector or "").strip()
    if not text or len(text) > 120:
        return False
    if _BAD_SELECTOR.search(text):
        return False
    # Bare tag
    if re.fullmatch(r"[a-zA-Z][\w-]*", text) and text.lower() in AUI_FORBIDDEN_HIDE:
        return False
    return True


def sanitize_page_adaptation(raw: dict) -> dict:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, Any] = {}
    summary = raw.get("simplifiedSummary")
    if isinstance(summary, str) and summary.strip():
        out["simplifiedSummary"] = summary.strip()[:800]
    level = raw.get("readingLevel")
    if isinstance(level, str) and level.strip():
        out["readingLevel"] = level.strip()[:40]
    layout = raw.get("layout")
    if isinstance(layout, dict):
        out["layout"] = {
            k: bool(layout[k])
            for k in (
                "hideNonEssential",
                "largeButtons",
                "increasedSpacing",
            )
            if k in layout
        }
        if "columns" in layout and isinstance(layout["columns"], (int, float)):
            out["layout"]["columns"] = max(1, min(3, int(layout["columns"])))
    css = raw.get("cssOverrides")
    if isinstance(css, str) and css.strip() and "expression(" not in css.lower():
        out["cssOverrides"] = css.strip()[:4000]
    hides = raw.get("elementsToHideSelectors")
    if isinstance(hides, list):
        safe = [str(s).strip() for s in hides if is_safe_hide_selector(str(s))]
        out["elementsToHideSelectors"] = safe[:40]
    return out


def enrich_page_adaptation(
    user_id: str,
    chrome_proposal: dict,
    page_extract: Optional[dict] = None,
) -> dict:
    """
    Return page_adaptation dict, or {}.

    Without a page extract there is nothing to rewrite — chrome suggestions
    still work. Callers may pass extract later via a dedicated route.
    """
    if not page_extract or not isinstance(page_extract, dict):
        return {}

    system = (
        "Tu es l'agent d'adaptation de page de Navi. Réponds UNIQUEMENT avec un "
        "objet JSON valide contenant: simplifiedSummary (string), readingLevel "
        "(string), layout {columns, hideNonEssential, largeButtons, "
        "increasedSpacing}, cssOverrides (string CSS sûr), "
        "elementsToHideSelectors (liste de sélecteurs CSS). "
        "Ne cache jamais body, main, h1, p, a, button, input, form."
    )
    user = json.dumps(
        {
            "chrome": {
                k: chrome_proposal.get(k)
                for k in (
                    "fontScale",
                    "minTouchTarget",
                    "contrast",
                    "reduceMotion",
                    "pacing",
                )
                if k in chrome_proposal
            },
            "page": {
                "url": page_extract.get("url"),
                "title": page_extract.get("title"),
                "text": (page_extract.get("main_content_text") or "")[:1500],
            },
            "user_id": user_id,
        },
        ensure_ascii=False,
    )

    parsed = _complete_json(system, user)
    return sanitize_page_adaptation(parsed or {})


def _complete_json(system: str, user: str) -> Optional[dict]:
    try:
        import groq_client

        if groq_client.groq_configured():
            return groq_client.complete_json(
                system, user, max_tokens=1200, agent="agent5"
            )
    except Exception as exc:  # noqa: BLE001
        print(f"[adaptation_agent] groq failed: {type(exc).__name__}: {exc}")

    try:
        import config
        from mistral_client import make_client

        key = config.get_agent_key("chat") or config.MISTRAL_API_KEY
        if not key:
            return None
        client = make_client(key)
        response = client.chat.complete(
            model=config.CHAT_MODEL or "mistral-small-latest",
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user + "\n\nJSON only."},
            ],
            max_tokens=1200,
        )
        text = response.choices[0].message.content or ""
        start = text.find("{")
        end = text.rfind("}")
        if start < 0 or end <= start:
            return None
        parsed = json.loads(text[start : end + 1])
        return parsed if isinstance(parsed, dict) else None
    except Exception as exc:  # noqa: BLE001
        print(f"[adaptation_agent] mistral failed: {type(exc).__name__}: {exc}")
        return None
