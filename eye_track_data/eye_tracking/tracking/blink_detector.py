"""
Blink detection using the Eye Aspect Ratio (EAR) algorithm.

The EAR measures the ratio of vertical to horizontal eye distances.
A blink is registered when EAR drops below a threshold for a
configurable number of consecutive frames.
"""

import time
from collections import deque
from typing import List, Tuple

from config import BlinkSettings
from models.gaze_data import BlinkState
from utils import euclidean_distance


class BlinkDetector:
    """
    Detects blinks using the Eye Aspect Ratio (EAR) algorithm.

    Maintains a rolling blink count and computes blinks-per-minute
    over a configurable time window.
    """

    def __init__(self, settings: BlinkSettings) -> None:
        self._threshold = settings.ear_threshold
        self._consec_frames = settings.consec_frames
        self._rate_window = settings.rate_window_sec

        # State
        self._frame_counter = 0  # consecutive frames below threshold
        self._blink_count = 0
        self._blink_active = False
        self._blink_timestamps: deque = deque()  # for rolling rate

    @staticmethod
    def compute_ear(eye_points: List[Tuple[float, float]]) -> float:
        """
        Compute the Eye Aspect Ratio for 6 landmark points.

        Points order: [outer_corner, upper_1, upper_2, inner_corner, lower_2, lower_1]

        EAR = (||p1-p5|| + ||p2-p4||) / (2 * ||p0-p3||)

        Args:
            eye_points: List of 6 (x, y) tuples.

        Returns:
            EAR value (typically 0.15–0.35 for open eyes).
        """
        if len(eye_points) < 6:
            return 0.0

        p0, p1, p2, p3, p4, p5 = eye_points

        # Vertical distances
        v1 = euclidean_distance(p1, p5)
        v2 = euclidean_distance(p2, p4)

        # Horizontal distance
        h = euclidean_distance(p0, p3)

        if h < 1e-9:
            return 0.0

        ear = (v1 + v2) / (2.0 * h)
        return ear

    def update(
        self,
        ear_left: float,
        ear_right: float,
        timestamp: float,
    ) -> BlinkState:
        """
        Update blink detection with new EAR values.

        Args:
            ear_left: Left eye EAR.
            ear_right: Right eye EAR.
            timestamp: Current frame timestamp.

        Returns:
            Updated BlinkState.
        """
        avg_ear = (ear_left + ear_right) / 2.0

        if avg_ear < self._threshold:
            self._frame_counter += 1
            self._blink_active = True
        else:
            if self._frame_counter >= self._consec_frames:
                # Blink completed
                self._blink_count += 1
                self._blink_timestamps.append(timestamp)
            self._frame_counter = 0
            self._blink_active = False

        # Prune old timestamps outside the rolling window
        cutoff = timestamp - self._rate_window
        while self._blink_timestamps and self._blink_timestamps[0] < cutoff:
            self._blink_timestamps.popleft()

        # Compute blink rate (blinks per minute)
        window_blinks = len(self._blink_timestamps)
        if self._rate_window > 0:
            blink_rate = (window_blinks / self._rate_window) * 60.0
        else:
            blink_rate = 0.0

        return BlinkState(
            active=self._blink_active,
            count=self._blink_count,
            blink_rate=round(blink_rate, 1),
            ear_left=round(ear_left, 4),
            ear_right=round(ear_right, 4),
        )

    def reset(self) -> None:
        """Reset blink detection state."""
        self._frame_counter = 0
        self._blink_count = 0
        self._blink_active = False
        self._blink_timestamps.clear()
