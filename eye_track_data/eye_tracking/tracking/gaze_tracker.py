"""
Gaze direction estimation.

Computes gaze direction (LEFT/RIGHT/UP/DOWN/CENTER) from the
relative position of the iris center within the eye contour,
and produces a normalized 3D gaze vector.
"""

import math
from typing import List, Tuple

from config import GazeSettings
from models.eye_data import EyeLandmarks, IrisData
from models.gaze_data import GazeVector
from utils import normalize_vector


class GazeTracker:
    """
    Estimates gaze direction from iris position relative to eye geometry.

    The horizontal and vertical ratios of iris position within the eye
    are used to classify gaze direction and produce a 3D vector.
    """

    def __init__(self, settings: GazeSettings) -> None:
        self._h_dead = settings.horizontal_dead_zone
        self._v_dead = settings.vertical_dead_zone

    def estimate(
        self,
        left_eye: EyeLandmarks,
        right_eye: EyeLandmarks,
        left_iris: IrisData,
        right_iris: IrisData,
    ) -> GazeVector:
        """
        Estimate gaze direction from eye and iris landmarks.

        Args:
            left_eye: Left eye landmark data.
            right_eye: Right eye landmark data.
            left_iris: Left iris data.
            right_iris: Right iris data.

        Returns:
            GazeVector with direction classification and 3D vector.
        """
        # Compute horizontal ratio for each eye
        h_left = self._horizontal_ratio(left_eye, left_iris)
        h_right = self._horizontal_ratio(right_eye, right_iris)

        # Compute vertical ratio for each eye
        v_left = self._vertical_ratio(left_eye, left_iris)
        v_right = self._vertical_ratio(right_eye, right_iris)

        # Average both eyes for more stable estimation
        h_ratio = (h_left + h_right) / 2.0
        v_ratio = (v_left + v_right) / 2.0

        # Classify direction
        direction = self._classify_direction(h_ratio, v_ratio)

        # Compute 3D gaze vector
        # Map ratios from [0, 1] to [-1, 1]
        gaze_x = (h_ratio - 0.5) * 2.0  # negative = left, positive = right
        gaze_y = (v_ratio - 0.5) * 2.0  # negative = up, positive = down
        # Z component represents forward gaze depth (larger when centered)
        gaze_z = 1.0 - math.sqrt(gaze_x ** 2 + gaze_y ** 2) * 0.5
        gaze_z = max(gaze_z, 0.1)

        vector = normalize_vector((gaze_x, gaze_y, gaze_z))

        return GazeVector(
            direction=direction,
            vector=(round(vector[0], 2), round(vector[1], 2), round(vector[2], 2)),
            horizontal_ratio=round(h_ratio, 4),
            vertical_ratio=round(v_ratio, 4),
        )

    def _horizontal_ratio(
        self, eye: EyeLandmarks, iris: IrisData
    ) -> float:
        """
        Compute horizontal iris position ratio within the eye contour.

        0.0 = iris at far left corner, 1.0 = iris at far right corner.
        0.5 = centered horizontally.
        """
        points = eye.contour_points if eye.contour_points else eye.ear_points
        if not points:
            return 0.5

        xs = [p[0] for p in points]
        min_x, max_x = min(xs), max(xs)

        eye_width = max_x - min_x
        if eye_width < 1e-6:
            return 0.5

        ratio = (iris.center[0] - min_x) / eye_width
        return max(0.0, min(1.0, ratio))

    def _vertical_ratio(
        self, eye: EyeLandmarks, iris: IrisData
    ) -> float:
        """
        Compute vertical iris position ratio within the eye contour.

        0.0 = iris at top eyelid, 1.0 = iris at bottom eyelid.
        0.5 = centered vertically.
        """
        points = eye.contour_points if eye.contour_points else eye.ear_points
        if not points:
            return 0.5

        ys = [p[1] for p in points]
        min_y, max_y = min(ys), max(ys)

        eye_height = max_y - min_y
        if eye_height < 1e-6:
            return 0.5

        ratio = (iris.center[1] - min_y) / eye_height
        return max(0.0, min(1.0, ratio))

    def _classify_direction(self, h_ratio: float, v_ratio: float) -> str:
        """
        Classify gaze direction based on iris position ratios.

        Uses configurable dead zones around center (0.5).
        """
        h_offset = h_ratio - 0.5
        v_offset = v_ratio - 0.5

        # Check if within dead zone (center)
        if abs(h_offset) <= self._h_dead and abs(v_offset) <= self._v_dead:
            return "CENTER"

        # Determine dominant axis
        if abs(h_offset) > abs(v_offset):
            return "RIGHT" if h_offset > 0 else "LEFT"
        else:
            return "DOWN" if v_offset > 0 else "UP"

