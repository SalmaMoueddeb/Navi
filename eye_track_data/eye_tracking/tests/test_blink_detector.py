"""
Tests for blink detection logic.

Verifies blink state transitions, counting, and rolling blink rate.
"""

import time
import pytest

from config import BlinkSettings
from tracking.blink_detector import BlinkDetector


def _default_detector(threshold=0.21, consec=3, window=60.0):
    """Create a BlinkDetector with configurable settings."""
    settings = BlinkSettings()
    settings.ear_threshold = threshold
    settings.consec_frames = consec
    settings.rate_window_sec = window
    return BlinkDetector(settings)


class TestBlinkDetector:
    """Test blink detection state machine."""

    def test_no_blink_with_open_eyes(self):
        """No blink should be registered when EAR stays above threshold."""
        detector = _default_detector()
        t = time.time()

        for i in range(30):
            state = detector.update(0.30, 0.30, t + i * 0.033)

        assert state.active is False
        assert state.count == 0

    def test_blink_detected_after_consec_frames(self):
        """A blink should be counted after closing then opening eyes."""
        detector = _default_detector(threshold=0.21, consec=3)
        t = time.time()

        # Open eyes for 5 frames
        for i in range(5):
            detector.update(0.30, 0.30, t + i * 0.033)

        # Close eyes for 4 frames (above consec threshold of 3)
        for i in range(5, 9):
            state = detector.update(0.15, 0.15, t + i * 0.033)
            assert state.active is True

        # Open eyes — blink should be counted
        state = detector.update(0.30, 0.30, t + 9 * 0.033)
        assert state.active is False
        assert state.count == 1

    def test_short_closure_not_counted(self):
        """Closure shorter than consec_frames should NOT be counted."""
        detector = _default_detector(threshold=0.21, consec=3)
        t = time.time()

        # Open
        for i in range(5):
            detector.update(0.30, 0.30, t + i * 0.033)

        # Close for only 2 frames (below consec=3)
        for i in range(5, 7):
            detector.update(0.15, 0.15, t + i * 0.033)

        # Open
        state = detector.update(0.30, 0.30, t + 7 * 0.033)
        assert state.count == 0

    def test_multiple_blinks(self):
        """Multiple blinks should increment the counter correctly."""
        detector = _default_detector(threshold=0.21, consec=2)
        t = time.time()
        frame = 0

        for blink_num in range(3):
            # Open
            for _ in range(3):
                detector.update(0.30, 0.30, t + frame * 0.033)
                frame += 1
            # Close (2 frames)
            for _ in range(3):
                detector.update(0.10, 0.10, t + frame * 0.033)
                frame += 1
            # Open (triggers count)
            state = detector.update(0.30, 0.30, t + frame * 0.033)
            frame += 1

        assert state.count == 3

    def test_blink_rate_calculation(self):
        """Blink rate should reflect blinks per minute within the window."""
        detector = _default_detector(threshold=0.21, consec=1, window=10.0)
        t = time.time()

        # Simulate 5 blinks over ~1 second
        frame = 0
        for _ in range(5):
            # Close
            for _ in range(2):
                detector.update(0.10, 0.10, t + frame * 0.033)
                frame += 1
            # Open
            state = detector.update(0.30, 0.30, t + frame * 0.033)
            frame += 1

        assert state.count == 5
        assert state.blink_rate > 0

    def test_reset(self):
        """Reset should clear all state."""
        detector = _default_detector()
        t = time.time()

        # Generate a blink
        for i in range(4):
            detector.update(0.10, 0.10, t + i * 0.033)
        detector.update(0.30, 0.30, t + 4 * 0.033)

        detector.reset()
        state = detector.update(0.30, 0.30, t + 5 * 0.033)
        assert state.count == 0
        assert state.active is False
