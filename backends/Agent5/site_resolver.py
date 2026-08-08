"""
Agent 5 — Site resolution helpers (Phase 10 decomposition).
"""

from __future__ import annotations

from typing import Any, Optional


def extract_target_site(result: dict[str, Any] | None) -> Optional[str]:
    if not result:
        return None
    site = result.get("target_site") or result.get("site")
    if not site:
        return None
    text = str(site).strip().lower()
    return text or None


def is_known_site(site: str | None, known: set[str] | None = None) -> bool:
    if not site:
        return False
    if not known:
        return True
    host = str(site).strip().lower().removeprefix("https://").removeprefix("http://")
    host = host.split("/")[0]
    return host in known or any(host.endswith(k) for k in known)
