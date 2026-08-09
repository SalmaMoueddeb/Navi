"""
Build session-context additions for chat / Agent 5 prompts.

The mobile client owns the live result list; this module only formats what
the wire already carries so follow-ups ("filtre selon le prix") stay on the
current result set instead of starting a new search.
"""

from __future__ import annotations

from typing import Any, Optional


def sanitize_session_context(raw: Any) -> Optional[dict[str, Any]]:
    """Accept a string summary or a small dict from the mobile client."""
    if raw is None:
        return None
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return None
        return {"summary": text[:3000], "results_count": 0}
    if not isinstance(raw, dict):
        return None

    summary = str(raw.get("summary") or "").strip()
    if not summary and raw.get("last_query"):
        summary = (
            f"Dernière recherche: {raw.get('last_query')}. "
            f"{raw.get('results_count', 0)} produits en session."
        )
    if not summary and not raw.get("last_query") and not raw.get("results_count"):
        return None

    return {
        "summary": summary[:3000],
        "last_action": str(raw.get("last_action") or "")[:80] or None,
        "last_query": str(raw.get("last_query") or "")[:200] or None,
        "results_count": int(raw.get("results_count") or 0),
        "current_site": str(raw.get("current_site") or "")[:120] or None,
        "applied_filters": raw.get("applied_filters")
        if isinstance(raw.get("applied_filters"), dict)
        else {},
    }


def session_context_prompt_block(session_context: Optional[dict[str, Any]]) -> str:
    """French system-prompt fragment stressing follow-up interpretation."""
    if not session_context:
        return ""

    summary = session_context.get("summary") or ""
    count = session_context.get("results_count") or 0
    return (
        "\n\nCONTEXTE ACTUEL DE LA SESSION:\n"
        f"{summary}\n\n"
        "Quand l'utilisateur demande un filtre, un tri ou « montre-moi X », "
        f"il parle de ces {count} résultats déjà trouvés. "
        "N'essaie PAS de lancer une nouvelle recherche : affine les résultats existants."
    )
