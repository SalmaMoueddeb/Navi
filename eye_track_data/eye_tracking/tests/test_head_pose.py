"""
Tests for head pose estimation.

Verifies Euler angle extraction from known rotation matrices
and the overall solvePnP pipeline.
"""

import math

import numpy as np
import pytest

from detectors.head_pose import HeadPoseEstimator


class TestHeadPoseEulerAngles:
    """Test Euler angle decomposition from rotation matrices."""

    def test_identity_rotation(self):
        """Identity matrix should yield zero angles."""
        R = np.eye(3)
        yaw, pitch, roll = HeadPoseEstimator._rotation_matrix_to_euler(R)
        assert abs(yaw) < 1.0, f"Expected ~0 yaw, got {yaw}"
        assert abs(pitch) < 1.0, f"Expected ~0 pitch, got {pitch}"
        assert abs(roll) < 1.0, f"Expected ~0 roll, got {roll}"

    def test_yaw_rotation(self):
        """Rotation around Y axis should produce yaw."""
        angle = math.radians(30)
        R = np.array([
            [math.cos(angle), 0, math.sin(angle)],
            [0, 1, 0],
            [-math.sin(angle), 0, math.cos(angle)],
        ])
        yaw, pitch, roll = HeadPoseEstimator._rotation_matrix_to_euler(R)
        assert abs(yaw - 30.0) < 2.0, f"Expected ~30 yaw, got {yaw}"

    def test_pitch_rotation(self):
        """Rotation around X axis should produce pitch."""
        angle = math.radians(20)
        R = np.array([
            [1, 0, 0],
            [0, math.cos(angle), -math.sin(angle)],
            [0, math.sin(angle), math.cos(angle)],
        ])
        yaw, pitch, roll = HeadPoseEstimator._rotation_matrix_to_euler(R)
        assert abs(pitch - 20.0) < 2.0, f"Expected ~20 pitch, got {pitch}"

    def test_roll_rotation(self):
        """Rotation around Z axis should produce roll."""
        angle = math.radians(15)
        R = np.array([
            [math.cos(angle), -math.sin(angle), 0],
            [math.sin(angle), math.cos(angle), 0],
            [0, 0, 1],
        ])
        yaw, pitch, roll = HeadPoseEstimator._rotation_matrix_to_euler(R)
        assert abs(roll - 15.0) < 2.0, f"Expected ~15 roll, got {roll}"

    def test_estimator_initialization(self):
        """HeadPoseEstimator should initialize with valid camera matrix."""
        estimator = HeadPoseEstimator(640, 480)
        assert estimator._camera_matrix.shape == (3, 3)
        assert estimator._camera_matrix[0, 0] == 640.0  # focal length
        assert estimator._camera_matrix[0, 2] == 320.0  # center x
        assert estimator._camera_matrix[1, 2] == 240.0  # center y

    def test_gimbal_lock_case(self):
        """Should handle near-gimbal-lock (yaw ~90°) without error."""
        angle = math.radians(89)
        R = np.array([
            [math.cos(angle), 0, math.sin(angle)],
            [0, 1, 0],
            [-math.sin(angle), 0, math.cos(angle)],
        ])
        yaw, pitch, roll = HeadPoseEstimator._rotation_matrix_to_euler(R)
        # Should not crash and should return a number
        assert isinstance(yaw, float)
        assert isinstance(pitch, float)
        assert isinstance(roll, float)
