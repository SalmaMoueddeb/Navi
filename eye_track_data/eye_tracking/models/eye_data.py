"""
Internal data classes for intermediate eye tracking state.

These are lightweight dataclasses used within the processing pipeline,
distinct from the Pydantic output models.
"""

from dataclasses import dataclass, field
from typing import List, Optional, Tuple


@dataclass
class EyeLandmarks:
    """Raw landmark coordinates for a single eye."""

    # 6 EAR landmarks: [corner_outer, upper1, upper2, corner_inner, lower1, lower2]
    ear_points: List[Tuple[float, float]] = field(default_factory=list)
    # Full eyelid contour landmarks (for center computation)
    contour_points: List[Tuple[float, float]] = field(default_factory=list)
    # Computed eye center (mean of contour)
    center: Tuple[float, float] = (0.0, 0.0)


@dataclass
class IrisData:
    """Iris landmark data for a single eye."""

    center: Tuple[float, float] = (0.0, 0.0)
    ring: List[Tuple[float, float]] = field(default_factory=list)
    radius: float = 0.0


@dataclass
class SingleEyeState:
    """Complete state for a single eye in a frame."""

    landmarks: EyeLandmarks = field(default_factory=EyeLandmarks)
    iris: IrisData = field(default_factory=IrisData)
    ear: float = 0.0
    open_probability: float = 1.0
    velocity: float = 0.0


@dataclass
class EyeTrackingState:
    """Combined state for both eyes."""

    left: SingleEyeState = field(default_factory=SingleEyeState)
    right: SingleEyeState = field(default_factory=SingleEyeState)
    face_detected: bool = False
    face_confidence: float = 0.0
