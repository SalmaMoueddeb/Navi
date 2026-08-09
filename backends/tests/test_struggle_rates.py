"""Extension / struggle rates map to mistap_rate, zoom_rate, hesitation_rate."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from parsers.struggle import capabilities_from_struggle  # noqa: E402


REMOVED = {
    "detail_processing_affinity",
    "cognitive_load_index",
    "struggle_score_composite",
}


def test_rate_math_from_synthetic_summary():
    # 2 minutes, counts at FULLY_BAD_PER_MINUTE → scores ~1.0
    report = {
        "session_duration_ms": 120_000,
        "summary": {
            "tapMiss": 6,  # 3/min → 1.0
            "pinchZoom": 4,  # 2/min → 1.0
            "scrollHesitation": 6,  # 3/min → 1.0
        },
    }
    rows = capabilities_from_struggle(report)
    by_name = {r["name"]: r["value"] for r in rows}
    assert by_name["mistap_rate"] == 1.0
    assert by_name["zoom_rate"] == 1.0
    assert by_name["hesitation_rate"] == 1.0
    assert by_name["visual_zoom_reliance"] == 1.0
    assert REMOVED.isdisjoint(by_name)


def test_partial_rates_and_short_session():
    assert capabilities_from_struggle({"session_duration_ms": 5_000, "summary": {"tapMiss": 10}}) == []

    rows = capabilities_from_struggle(
        {
            "session_duration_ms": 60_000,
            "summary": {"tapMiss": 1, "pinchZoom": 0, "scrollHesitation": 0},
        }
    )
    by_name = {r["name"]: r["value"] for r in rows}
    assert by_name["mistap_rate"] == round((1 / 1) / 3.0, 3)
    assert REMOVED.isdisjoint(by_name)
