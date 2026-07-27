"""
Tests for gaze estimation logic.

Verifies direction classification from known iris/eye positions.
"""

import pytest

from config import GazeSettings
from models.eye_data import EyeLandmarks, IrisData
from tracking.gaze_tracker import GazeTracker


def _make_eye(outer_x, inner_x, top_y, bottom_y):
    """
    Create a simplified EyeLandmarks with 6 EAR points.

    Points: [outer_corner, upper_1, upper_2, inner_corner, lower_2, lower_1]
    """
    mid_x = (outer_x + inner_x) / 2.0
    mid_y = (top_y + bottom_y) / 2.0
    return EyeLandmarks(
        ear_points=[
            (outer_x, mid_y),   # p0: outer
            (mid_x, top_y),     # p1: upper 1
            (mid_x, top_y),     # p2: upper 2
            (inner_x, mid_y),   # p3: inner
            (mid_x, bottom_y),  # p4: lower 2
            (mid_x, bottom_y),  # p5: lower 1
        ],
        contour_points=[],
        center=((outer_x + inner_x) / 2.0, mid_y),
    )


def _make_iris(x, y):
    """Create an IrisData with the given center."""
    return IrisData(center=(x, y), ring=[], radius=0.01)


def _default_tracker(h_dead=0.15, v_dead=0.15):
    """Create a GazeTracker with configurable dead zones."""
    settings = GazeSettings()
    settings.horizontal_dead_zone = h_dead
    settings.vertical_dead_zone = v_dead
    return GazeTracker(settings)


class TestGazeEstimation:
    """Test gaze direction classification."""

    def test_center_gaze(self):
        """Iris centered in eye → CENTER direction."""
        tracker = _default_tracker()
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        iris = _make_iris(0.4, 0.5)  # centered

        result = tracker.estimate(eye, eye, iris, iris)
        assert result.direction == "CENTER"

    def test_left_gaze(self):
        """Iris toward outer corner → LEFT direction."""
        tracker = _default_tracker(h_dead=0.1)
        # Left eye: outer at 0.3, inner at 0.5
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        # Iris near outer corner (low ratio)
        iris = _make_iris(0.32, 0.5)

        result = tracker.estimate(eye, eye, iris, iris)
        assert result.direction == "LEFT"

    def test_right_gaze(self):
        """Iris toward inner corner → RIGHT direction."""
        tracker = _default_tracker(h_dead=0.1)
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        # Iris near inner corner (high ratio)
        iris = _make_iris(0.48, 0.5)

        result = tracker.estimate(eye, eye, iris, iris)
        assert result.direction == "RIGHT"

    def test_up_gaze(self):
        """Iris toward top eyelid → UP direction."""
        tracker = _default_tracker(v_dead=0.1)
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        # Iris near top
        iris = _make_iris(0.4, 0.42)

        result = tracker.estimate(eye, eye, iris, iris)
        assert result.direction == "UP"

    def test_down_gaze(self):
        """Iris toward bottom eyelid → DOWN direction."""
        tracker = _default_tracker(v_dead=0.1)
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        # Iris near bottom
        iris = _make_iris(0.4, 0.58)

        result = tracker.estimate(eye, eye, iris, iris)
        assert result.direction == "DOWN"

    def test_gaze_vector_is_normalized(self):
        """Gaze vector should be approximately unit length."""
        tracker = _default_tracker()
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        iris = _make_iris(0.35, 0.45)

        result = tracker.estimate(eye, eye, iris, iris)
        magnitude = sum(v ** 2 for v in result.vector) ** 0.5
        assert abs(magnitude - 1.0) < 0.01, f"Vector not unit length: {magnitude}"

    def test_gaze_vector_components(self):
        """Gaze vector should have valid x, y, z components."""
        tracker = _default_tracker()
        eye = _make_eye(0.3, 0.5, 0.4, 0.6)
        iris = _make_iris(0.4, 0.5)

        result = tracker.estimate(eye, eye, iris, iris)
        assert len(result.vector) == 3
        # Z should be positive (forward-facing)
        assert result.vector[2] > 0
