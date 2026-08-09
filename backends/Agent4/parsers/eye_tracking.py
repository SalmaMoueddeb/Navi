"""
parsers/eye_tracking.py — Parse eye-tracking output into NormalizedSignals.

Gaze is the weakest evidence in the system and is capped at 0.05 by
`SOURCE_WEIGHT_CAPS`, one fourteenth of a calibration game. That is deliberate:
a webcam estimate of where someone is looking is confounded by lighting, glasses,
head position and how far away they are sitting. It can suggest a direction over
many sessions; it must never be able to resize an interface on its own.

The six mappings below are pinned by `tests/test_parsers.py`, which predates this
file — the contract was specified by its test before it was implemented.
"""

from datetime import datetime
from typing import Any, Dict, List

from models import NormalizedSignal, PlatformScope, SourceType

# Long fixations mean the eye is dwelling to resolve a glyph, which is what
# reading text that is too small looks like from the outside.
FIXATION_BASELINE_SECONDS = 0.3
FIXATION_TO_FONT_SCALE = 2.0
FONT_SCALE_MIN = 1.0
FONT_SCALE_MAX = 2.0

# Short saccades mean the gaze is hopping between things that are close
# together, i.e. the layout is denser than the user can comfortably scan.
SACCADE_SPARSE_BELOW = 3.0
SACCADE_DENSE_ABOVE = 6.0

CONTRAST_SEEKING_HIGH = 0.6

# Direct measurements get the full cap; inferences from them get less.
CONFIDENCE_MEASURED = 0.05
CONFIDENCE_INFERRED = 0.04


def parse_eye_tracking_output(
    data: Dict[str, Any], timestamp: datetime
) -> List[NormalizedSignal]:
    """
    Convert eye-tracking output into normalized signals.

    Expected input fields (all optional):
        fixation_duration_avg: float (seconds)
        saccade_length_avg: float (degrees of visual angle)
        rereading_ratio: float (0-1)
        gaze_confidence: float (0-1)
        contrast_seeking_score: float (0-1)
        visual_load_score: float (0-1)

    Absent fields produce no signal. Silence is not evidence of a normal value,
    and emitting a default here would let a failed capture look like a reading.
    """
    signals: List[NormalizedSignal] = []

    def add(field_name: str, value: Any, signal_type: str, confidence: float, evidence: dict):
        signals.append(
            NormalizedSignal(
                source=SourceType.EYE_TRACKING,
                signal_type=signal_type,
                field_name=field_name,
                value=value,
                confidence=confidence,
                timestamp=timestamp,
                platform_scope=PlatformScope.ALL,
                evidence=evidence,
            )
        )

    # fixation_duration_avg → font_scale
    if "fixation_duration_avg" in data:
        fixation = float(data["fixation_duration_avg"])
        scale = 1.0 + (fixation - FIXATION_BASELINE_SECONDS) * FIXATION_TO_FONT_SCALE
        scale = round(min(FONT_SCALE_MAX, max(FONT_SCALE_MIN, scale)), 2)
        add(
            "font_scale",
            scale,
            "fixation_duration",
            CONFIDENCE_INFERRED,
            {"fixation_duration_avg": fixation},
        )

    # saccade_length_avg → navigation_density
    if "saccade_length_avg" in data:
        saccade = float(data["saccade_length_avg"])
        if saccade < SACCADE_SPARSE_BELOW:
            density = "sparse"
        elif saccade < SACCADE_DENSE_ABOVE:
            density = "normal"
        else:
            density = "dense"
        add(
            "navigation_density",
            density,
            "saccade_length",
            CONFIDENCE_INFERRED,
            {"saccade_length_avg": saccade},
        )

    # rereading_ratio → reading_effort. Re-reading the same line is the most
    # direct behavioural read on effort available from gaze.
    if "rereading_ratio" in data:
        ratio = float(data["rereading_ratio"])
        add(
            "reading_effort",
            round(min(1.0, max(0.0, ratio)), 4),
            "rereading",
            CONFIDENCE_MEASURED,
            {"rereading_ratio": ratio},
        )

    # gaze_confidence → gaze_confidence. How much the tracker trusts itself,
    # passed through so downstream consumers can discount the rest.
    if "gaze_confidence" in data:
        confidence_value = float(data["gaze_confidence"])
        add(
            "gaze_confidence",
            round(min(1.0, max(0.0, confidence_value)), 4),
            "gaze_confidence",
            CONFIDENCE_MEASURED,
            {"gaze_confidence": confidence_value},
        )

    # contrast_seeking_score → contrast
    if "contrast_seeking_score" in data:
        seeking = float(data["contrast_seeking_score"])
        add(
            "contrast",
            "high" if seeking > CONTRAST_SEEKING_HIGH else "normal",
            "contrast_seeking",
            CONFIDENCE_INFERRED,
            {"contrast_seeking_score": seeking},
        )

    # visual_load_score → visual_load
    if "visual_load_score" in data:
        load = float(data["visual_load_score"])
        add(
            "visual_load",
            round(min(1.0, max(0.0, load)), 4),
            "visual_load",
            CONFIDENCE_MEASURED,
            {"visual_load_score": load},
        )

    return signals
