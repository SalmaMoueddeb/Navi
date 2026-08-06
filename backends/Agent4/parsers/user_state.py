"""
parsers/user_state.py — On-device detection into NormalizedSignals.

THE GAP THIS FILLS. `normalize.py` could route game telemetry, communication
output and eye tracking, but nothing carried the app's own passive observation —
tremor from the accelerometer, pinch-zoom reliance, hesitation while scrolling.
That is the highest-volume evidence Navi collects and it had no way into the
profile at all.

WHAT IT RECEIVES. The body of `POST /api/v1/capabilities/sync` and
`POST /api/v1/struggle` after `backends/parsers/` have reduced them, i.e.
`{"capabilities": [{"name", "value", "trend"}, ...]}`. Names are the vocabulary in
`capability_types`, and each is 0..1.

WHY EVERYTHING HERE IS WEIGHTED AT 0.05. `SourceType.PASSIVE` is capped at one
fourteenth of a calibration game. Passive detection cannot distinguish a user who
struggles from a user on a train, holding the phone one-handed, in the sun. It is
right about the trend over weeks and frequently wrong about the moment, so it is
allowed to accumulate but never to act on a single sample.

WHICH DIRECTION EACH NUMBER RUNS. This is the part that is easy to invert, so it
is stated per row: `motor_precision` and `reading_comfort` are higher-is-better,
while `tremor_index`, `visual_zoom_reliance`, `mistap_rate`, `zoom_rate` and
`hesitation_rate` are higher-is-worse.
"""

from datetime import datetime
from typing import Any, Dict, List

from models import NormalizedSignal, PlatformScope, SourceType

TREMOR_LARGE_TARGET = 0.6
TREMOR_MEDIUM_TARGET = 0.35

# Reliance on pinch-zoom is the user telling us the text is too small, in the
# only vocabulary the browser gives them.
ZOOM_RELIANCE_STEP = 0.5
FONT_SCALE_MIN = 1.0
FONT_SCALE_MAX = 2.0

COGNITIVE_LOAD_SLOW = 0.6

CONFIDENCE = 0.05


def _clamp01(value: float) -> float:
    return round(min(1.0, max(0.0, value)), 4)


def parse_user_state_output(
    data: Dict[str, Any], timestamp: datetime
) -> List[NormalizedSignal]:
    """
    Convert on-device detection into normalized signals.

    Accepts either `{"capabilities": [...]}` or a bare list of readings, because
    the sync route and the struggle route shape their payloads differently and
    neither should have to know about this parser.
    """
    readings = data.get("capabilities") if isinstance(data, dict) else data
    if not isinstance(readings, list):
        return []

    values: Dict[str, float] = {}
    for row in readings:
        if not isinstance(row, dict):
            continue
        name = row.get("name")
        value = row.get("value")
        if isinstance(name, str) and isinstance(value, (int, float)):
            values[name] = float(value)

    signals: List[NormalizedSignal] = []

    def add(field_name: str, value: Any, signal_type: str, evidence: dict):
        signals.append(
            NormalizedSignal(
                source=SourceType.PASSIVE,
                signal_type=signal_type,
                field_name=field_name,
                value=value,
                confidence=CONFIDENCE,
                timestamp=timestamp,
                platform_scope=PlatformScope.ALL,
                evidence=evidence,
            )
        )

    # motor_precision (higher is better) → gesture_precision, straight through.
    if "motor_precision" in values:
        precision = values["motor_precision"]
        add(
            "gesture_precision",
            _clamp01(precision),
            "motor_precision",
            {"motor_precision": precision},
        )

    # reading_comfort (higher is better) → reading_effort. INVERTED.
    if "reading_comfort" in values:
        comfort = values["reading_comfort"]
        add(
            "reading_effort",
            _clamp01(1.0 - comfort),
            "reading_comfort",
            {"reading_comfort": comfort},
        )

    # tremor_index (higher is worse) → touch_target.
    if "tremor_index" in values:
        tremor = values["tremor_index"]
        if tremor >= TREMOR_LARGE_TARGET:
            target = "large"
        elif tremor >= TREMOR_MEDIUM_TARGET:
            target = "medium"
        else:
            target = "normal"
        add("touch_target", target, "tremor", {"tremor_index": tremor})

    # mistap_rate / low touch_accuracy → larger touch targets.
    if "mistap_rate" in values:
        mistap = values["mistap_rate"]
        if mistap >= TREMOR_LARGE_TARGET:
            add("touch_target", "large", "mistap_rate", {"mistap_rate": mistap})
        elif mistap >= TREMOR_MEDIUM_TARGET:
            add("touch_target", "medium", "mistap_rate", {"mistap_rate": mistap})

    if "touch_accuracy" in values:
        accuracy = values["touch_accuracy"]
        # Higher accuracy is better — invert into struggle for touch sizing.
        struggle = _clamp01(1.0 - accuracy)
        if struggle >= TREMOR_LARGE_TARGET:
            add("touch_target", "large", "touch_accuracy", {"touch_accuracy": accuracy})
        elif struggle >= TREMOR_MEDIUM_TARGET:
            add("touch_target", "medium", "touch_accuracy", {"touch_accuracy": accuracy})

    # visual_zoom_reliance / zoom_rate (higher is worse) → font_scale.
    zoom = None
    if "zoom_rate" in values:
        zoom = values["zoom_rate"]
    elif "visual_zoom_reliance" in values:
        zoom = values["visual_zoom_reliance"]
    if zoom is not None:
        scale = round(
            min(FONT_SCALE_MAX, max(FONT_SCALE_MIN, 1.0 + zoom * ZOOM_RELIANCE_STEP)), 2
        )
        add("font_scale", scale, "zoom", {"zoom": zoom})

    # hesitation_rate / slow reaction → pacing slow.
    if "hesitation_rate" in values:
        load = values["hesitation_rate"]
        if load >= COGNITIVE_LOAD_SLOW:
            add("pacing", "slow", "hesitation_rate", {"hesitation_rate": load})

    if "reaction_time_ms" in values:
        ms = values["reaction_time_ms"]
        if ms >= 800:
            add("pacing", "slow", "reaction_time_ms", {"reaction_time_ms": ms})

    return signals
