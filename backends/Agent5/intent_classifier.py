"""
Agent 5 — Intent classification surface (Phase 10 decomposition).

Thin facade over Agent5.handle for callers that only need intent status /
task_description / confidence. Keeps agent5.py as the implementation while
giving the architecture a clear boundary.
"""

from __future__ import annotations

from typing import Any, Optional


def classify_intent(
    agent5: Any,
    user_text: str,
    *,
    profile: Optional[dict] = None,
    page_context: Optional[dict] = None,
    output_modality: str = "text",
) -> dict[str, Any]:
    """
    Run Agent 5 and return the classification dict.
    """
    return agent5.handle(
        user_text,
        profile=profile,
        page_context=page_context,
        output_modality=output_modality,
    )


def is_feasible(result: dict[str, Any] | None) -> bool:
    return bool(result) and str(result.get("status") or "").strip() == "feasible"


def needs_clarification(result: dict[str, Any] | None) -> bool:
    return (
        bool(result)
        and str(result.get("status") or "").strip() == "needs_clarification"
    )
