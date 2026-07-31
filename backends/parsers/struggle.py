"""
WebView struggle report -> capability rows.

The mobile profiling service batches events it sees in the in-app browser —
pinch-zooms, tap misses, rapid double taps, scroll hesitation — and posts a
summary every few seconds. Those map onto the same capability vocabulary
everything else writes to.

RATES, NOT COUNTS. The client sends raw counts over a known session duration.
Ten mis-taps in thirty seconds and ten in an hour are not the same signal, so
everything is normalised per minute of session before being scored. This is the
convention the architecture doc asks for: whatever the source, what lands in a
capability row is a 0..1 ratio.
"""

from typing import Any, Optional

# The per-minute rate at which a signal is considered fully "bad". Set to match
# the REFERENCES table in apps/mobile/services/calculations/userStateScoring.js
# so the web surface and the native one score the same behaviour the same way.
FULLY_BAD_PER_MINUTE = {
    "tapMiss": 3.0,
    "rapidDoubleTap": 3.0,
    "pinchZoom": 2.0,
    "scrollHesitation": 3.0,
}

# Below this there is not enough session to compute an honest rate; a user who
# opened a page and immediately mis-tapped once is not a user in difficulty.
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

    zoom = _rate_score(summary.get("pinchZoom", 0), minutes, "pinchZoom")
    if zoom is not None:
        rows.append({"name": "visual_zoom_reliance", "value": zoom, "trend": "stable"})

    # Hesitating and backtracking is the cognitive signal; mis-tapping is not.
    hesitation = _rate_score(summary.get("scrollHesitation", 0), minutes, "scrollHesitation")
    if hesitation is not None:
        rows.append({"name": "cognitive_load_index", "value": hesitation, "trend": "stable"})

    composite = report.get("struggle_score")
    if isinstance(composite, (int, float)):
        rows.append(
            {
                "name": "struggle_score_composite",
                "value": round(max(0.0, min(1.0, float(composite))), 3),
                "trend": "stable",
            }
        )

    return rows


def struggle_summary(events: list[dict[str, Any]]) -> dict[str, int]:
    """Count events by type, for clients that send the raw list."""
    summary: dict[str, int] = {}
    for event in events or []:
        key = (event or {}).get("type") or "unknown"
        summary[key] = summary.get(key, 0) + 1
    return summary
