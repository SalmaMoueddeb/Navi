"""
Agent 5 — Session state helpers (Phase 10 decomposition).

Wraps the pending-confirmation / history concerns that live on Agent5
instances so chat routes can talk to a smaller surface.
"""

from __future__ import annotations

from typing import Any, Optional


def has_pending_confirmation(agent5: Any) -> bool:
    pending = getattr(agent5, "pending_confirmation", None)
    return bool(pending)


def get_pending_confirmation(agent5: Any) -> Optional[dict]:
    pending = getattr(agent5, "pending_confirmation", None)
    return pending if isinstance(pending, dict) else None


def clear_pending(agent5: Any) -> None:
    if hasattr(agent5, "pending_confirmation"):
        agent5.pending_confirmation = None


def history_len(agent5: Any) -> int:
    history = getattr(agent5, "history", None)
    return len(history) if isinstance(history, list) else 0
