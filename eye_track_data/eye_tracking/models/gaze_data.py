"""
Internal data classes for gaze computation intermediates.
"""

from dataclasses import dataclass
from typing import Tuple


@dataclass
class GazeVector:
    """Computed gaze vector and direction classification."""

    direction: str = "CENTER"  # LEFT, RIGHT, UP, DOWN, CENTER
    vector: Tuple[float, float, float] = (0.0, 0.0, 1.0)
    horizontal_ratio: float = 0.5
    vertical_ratio: float = 0.5


@dataclass
class HeadPoseAngles:
    """Head pose Euler angles in degrees."""

    yaw: float = 0.0
    pitch: float = 0.0
    roll: float = 0.0


@dataclass
class FixationState:
    """Current fixation detection state."""

    active: bool = False
    duration_ms: float = 0.0
    centroid: Tuple[float, float] = (0.0, 0.0)


@dataclass
class BlinkState:
    """Current blink detection state."""

    active: bool = False
    count: int = 0
    blink_rate: float = 0.0  # blinks per minute
    ear_left: float = 0.0
    ear_right: float = 0.0
