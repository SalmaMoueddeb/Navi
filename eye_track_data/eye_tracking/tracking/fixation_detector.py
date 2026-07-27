"""
Fixation detection.

A fixation is declared when the gaze point remains stable
(below a velocity threshold) for a configurable minimum duration.
"""

import time
from typing import Optional, Tuple

from config import FixationSettings
from models.gaze_data import FixationState
from utils import euclidean_distance


class FixationDetector:
    """
    Detects gaze fixations based on spatial stability over time.

    A fixation begins when eye velocity drops below a threshold
    and is maintained for a minimum duration.
    """

    def __init__(self, settings: FixationSettings) -> None:
        self._velocity_threshold = settings.velocity_threshold
        self._min_duration_ms = settings.min_duration_ms

        # State
        self._fixation_start: Optional[float] = None
        self._fixation_active = False
        self._centroid_sum_x = 0.0
        self._centroid_sum_y = 0.0
        self._centroid_count = 0

    def update(
        self,
        gaze_point: Tuple[float, float],
        velocity: float,
        timestamp: float,
    ) -> FixationState:
        """
        Update fixation detection with current gaze data.

        Args:
            gaze_point: Current gaze point (x, y) normalized.
            velocity: Current average eye velocity.
            timestamp: Current frame timestamp.

        Returns:
            Updated FixationState.
        """
        if velocity <= self._velocity_threshold:
            # Gaze is stable
            if self._fixation_start is None:
                self._fixation_start = timestamp
                self._centroid_sum_x = 0.0
                self._centroid_sum_y = 0.0
                self._centroid_count = 0

            # Accumulate centroid
            self._centroid_sum_x += gaze_point[0]
            self._centroid_sum_y += gaze_point[1]
            self._centroid_count += 1

            duration_ms = (timestamp - self._fixation_start) * 1000.0

            if duration_ms >= self._min_duration_ms:
                self._fixation_active = True
                cx = self._centroid_sum_x / self._centroid_count
                cy = self._centroid_sum_y / self._centroid_count
                return FixationState(
                    active=True,
                    duration_ms=round(duration_ms, 0),
                    centroid=(round(cx, 2), round(cy, 2)),
                )
            else:
                # Below minimum duration — not yet a fixation
                return FixationState(active=False, duration_ms=0.0, centroid=(0.0, 0.0))
        else:
            # Gaze is moving — reset fixation
            self._fixation_start = None
            self._fixation_active = False
            self._centroid_sum_x = 0.0
            self._centroid_sum_y = 0.0
            self._centroid_count = 0
            return FixationState(active=False, duration_ms=0.0, centroid=(0.0, 0.0))

    def reset(self) -> None:
        """Reset fixation detection state."""
        self._fixation_start = None
        self._fixation_active = False
        self._centroid_sum_x = 0.0
        self._centroid_sum_y = 0.0
        self._centroid_count = 0
