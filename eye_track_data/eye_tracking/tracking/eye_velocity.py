"""
Eye movement velocity computation.

Computes frame-to-frame iris displacement divided by time delta,
yielding velocity in normalized units per second.
"""

from typing import Optional, Tuple

from utils import euclidean_distance


class EyeVelocityTracker:
    """
    Tracks iris movement velocity for both eyes.

    Computes velocity as the Euclidean distance between consecutive
    iris positions divided by the time interval.
    """

    def __init__(self) -> None:
        self._prev_left: Optional[Tuple[float, float]] = None
        self._prev_right: Optional[Tuple[float, float]] = None
        self._prev_timestamp: Optional[float] = None

    def update(
        self,
        left_iris: Tuple[float, float],
        right_iris: Tuple[float, float],
        timestamp: float,
    ) -> Tuple[float, float]:
        """
        Compute velocity for both eyes based on iris displacement.

        Args:
            left_iris: Current left iris center (x, y) normalized.
            right_iris: Current right iris center (x, y) normalized.
            timestamp: Current frame timestamp.

        Returns:
            Tuple of (left_velocity, right_velocity) in normalized units/sec.
        """
        left_vel = 0.0
        right_vel = 0.0

        if self._prev_timestamp is not None and self._prev_left is not None:
            dt = timestamp - self._prev_timestamp
            if dt > 1e-9:
                left_dist = euclidean_distance(left_iris, self._prev_left)
                right_dist = euclidean_distance(right_iris, self._prev_right)
                left_vel = left_dist / dt
                right_vel = right_dist / dt

        self._prev_left = left_iris
        self._prev_right = right_iris
        self._prev_timestamp = timestamp

        return round(left_vel, 1), round(right_vel, 1)

    def reset(self) -> None:
        """Reset velocity tracking state."""
        self._prev_left = None
        self._prev_right = None
        self._prev_timestamp = None
