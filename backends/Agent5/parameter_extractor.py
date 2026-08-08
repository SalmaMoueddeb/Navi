"""
Agent 5 — Parameter extraction helpers (Phase 10 decomposition).
"""

from __future__ import annotations

from typing import Any


def extract_parameters(result: dict[str, Any] | None) -> dict[str, str]:
    if not result or not isinstance(result.get("parameters"), dict):
        return {}
    out: dict[str, str] = {}
    for key, value in result["parameters"].items():
        if value is None:
            continue
        text = str(value).strip()
        if text:
            out[str(key)] = text
    return out


def missing_required(parameters: dict[str, str], required: list[str]) -> list[str]:
    return [key for key in required if not str(parameters.get(key) or "").strip()]
