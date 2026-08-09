"""
WebView / extension struggle report -> capability rows.

RATES, NOT COUNTS. Counts over a known session duration are normalised per
minute, then scored 0..1 against FULLY_BAD_PER_MINUTE.
"""

from typing import Any, Optional

FULLY_BAD_PER_MINUTE = {
    "tapMiss": 3.0,
    "rapidDoubleTap": 3.0,
    "pinchZoom": 2.0,
    "scrollHesitation": 3.0,
}

MIN_SESSION_MS = 20_000


def _rate_score(count: int, minutes: float, key: str) -> Optional[float]:
    reference = FULLY_BAD_PER_MINUTE.get(key)
    if not reference or minutes <= 0:
        return None
    return round(max(0.0, min(1.0, (count / minutes) / reference)), 3)


def capabilities_from_struggle(report: dict) -> list[dict]:
    duration_ms = report.get("session_duration_ms") or 0
    if duration_ms < MIN_SESSION_MS:
        return []

    minutes = duration_ms / 60_000
    summary: dict[str, int] = report.get("summary") or {}

    rows: list[dict] = []

    mistap = _rate_score(summary.get("tapMiss", 0), minutes, "tapMiss")
    if mistap is not None:
        rows.append({"name": "mistap_rate", "value": mistap, "trend": "stable"})

    zoom = _rate_score(summary.get("pinchZoom", 0), minutes, "pinchZoom")
    if zoom is not None:
        rows.append({"name": "zoom_rate", "value": zoom, "trend": "stable"})
        # Mobile-comparable alias for adaptation rules that still read zoom reliance.
        rows.append({"name": "visual_zoom_reliance", "value": zoom, "trend": "stable"})

    hesitation = _rate_score(summary.get("scrollHesitation", 0), minutes, "scrollHesitation")
    if hesitation is not None:
        rows.append({"name": "hesitation_rate", "value": hesitation, "trend": "stable"})

    return rows


def struggle_summary(events: list[dict[str, Any]]) -> dict[str, int]:
    """Count events by type, for clients that send the raw list."""
    summary: dict[str, int] = {}
    for event in events or []:
        key = (event or {}).get("type") or "unknown"
        summary[key] = summary.get(key, 0) + 1
    return summary
