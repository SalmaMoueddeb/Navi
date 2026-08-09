"""
Tests for EAR (Eye Aspect Ratio) calculation.

Verifies the EAR formula with known landmark configurations
including edge cases.
"""

import math
import pytest

from tracking.blink_detector import BlinkDetector


class TestEARCalculation:
    """Test the EAR computation with various landmark configurations."""

    def test_ear_open_eye(self):
        """EAR should be > 0.2 for an open eye configuration."""
        # Simulated open eye landmarks (normalized coords)
        # [outer_corner, upper_1, upper_2, inner_corner, lower_2, lower_1]
        open_eye = [
            (0.30, 0.50),  # p0: outer corner
            (0.35, 0.45),  # p1: upper 1
            (0.40, 0.44),  # p2: upper 2
            (0.50, 0.50),  # p3: inner corner
            (0.40, 0.56),  # p4: lower 2
            (0.35, 0.55),  # p5: lower 1
        ]
        ear = BlinkDetector.compute_ear(open_eye)
        assert ear > 0.2, f"Open eye EAR should be > 0.2, got {ear}"

    def test_ear_closed_eye(self):
        """EAR should be < 0.15 for a closed eye configuration."""
        # Simulated closed eye — upper and lower lids nearly touching
        closed_eye = [
            (0.30, 0.50),  # p0: outer corner
            (0.35, 0.49),  # p1: upper 1 (barely above center)
            (0.40, 0.49),  # p2: upper 2
            (0.50, 0.50),  # p3: inner corner
            (0.40, 0.51),  # p4: lower 2 (barely below center)
            (0.35, 0.51),  # p5: lower 1
        ]
        ear = BlinkDetector.compute_ear(closed_eye)
        assert ear < 0.15, f"Closed eye EAR should be < 0.15, got {ear}"

    def test_ear_symmetric_eye(self):
        """EAR for a perfectly symmetric eye should be consistent."""
        # Perfectly symmetric open eye
        symmetric = [
            (0.0, 0.0),   # p0: outer corner
            (0.25, -0.1),  # p1: upper 1
            (0.75, -0.1),  # p2: upper 2
            (1.0, 0.0),   # p3: inner corner
            (0.75, 0.1),  # p4: lower 2
            (0.25, 0.1),  # p5: lower 1
        ]
        ear = BlinkDetector.compute_ear(symmetric)
        # Vertical: sqrt(0 + 0.04) = 0.2 each pair
        # Horizontal: 1.0
        expected = (0.2 + 0.2) / (2.0 * 1.0)
        assert abs(ear - expected) < 1e-6, f"Expected {expected}, got {ear}"

    def test_ear_zero_horizontal_distance(self):
        """EAR should return 0.0 when horizontal distance is zero."""
        degenerate = [
            (0.5, 0.5),
            (0.5, 0.4),
            (0.5, 0.4),
            (0.5, 0.5),  # same x as p0 → zero width
            (0.5, 0.6),
            (0.5, 0.6),
        ]
        ear = BlinkDetector.compute_ear(degenerate)
        assert ear == 0.0

    def test_ear_too_few_points(self):
        """EAR should return 0.0 with fewer than 6 points."""
        assert BlinkDetector.compute_ear([]) == 0.0
        assert BlinkDetector.compute_ear([(0, 0)] * 3) == 0.0
        assert BlinkDetector.compute_ear([(0, 0)] * 5) == 0.0

    def test_ear_returns_positive_value(self):
        """EAR should always be non-negative."""
        # Random valid configuration
        points = [
            (0.3, 0.5),
            (0.35, 0.42),
            (0.42, 0.41),
            (0.52, 0.5),
            (0.42, 0.58),
            (0.35, 0.57),
        ]
        ear = BlinkDetector.compute_ear(points)
        assert ear >= 0.0
