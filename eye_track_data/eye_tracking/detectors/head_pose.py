"""
Head pose estimation using cv2.solvePnP.

Estimates yaw, pitch, and roll from 6 canonical facial landmarks
mapped to a generic 3D face model.
"""

import math
from typing import Optional

import cv2
import numpy as np

from models.gaze_data import HeadPoseAngles
from utils import logger

# ========================================================================
# 3D model points for a generic human face (in arbitrary units)
# ========================================================================
MODEL_POINTS_3D = np.array(
    [
        (0.0, 0.0, 0.0),  # Nose tip
        (0.0, -330.0, -65.0),  # Chin
        (-225.0, 170.0, -135.0),  # Left eye left corner
        (225.0, 170.0, -135.0),  # Right eye right corner
        (-150.0, -150.0, -125.0),  # Left mouth corner
        (150.0, -150.0, -125.0),  # Right mouth corner
    ],
    dtype=np.float64,
)

# Corresponding MediaPipe landmark indices
POSE_LANDMARK_INDICES = [1, 199, 33, 263, 61, 291]


class HeadPoseEstimator:
    """
    Estimates head pose (yaw, pitch, roll) from facial landmarks
    using the Perspective-n-Point algorithm.
    """

    def __init__(self, frame_width: int, frame_height: int) -> None:
        """
        Initialize with frame dimensions to estimate camera intrinsics.

        Args:
            frame_width: Image width in pixels.
            frame_height: Image height in pixels.
        """
        self._frame_w = frame_width
        self._frame_h = frame_height

        # Approximate camera matrix (assuming no lens distortion)
        focal_length = float(frame_width)
        center = (frame_width / 2.0, frame_height / 2.0)
        self._camera_matrix = np.array(
            [
                [focal_length, 0.0, center[0]],
                [0.0, focal_length, center[1]],
                [0.0, 0.0, 1.0],
            ],
            dtype=np.float64,
        )
        self._dist_coeffs = np.zeros((4, 1), dtype=np.float64)

    def estimate(self, landmarks: list) -> HeadPoseAngles:
        """
        Estimate head pose from face landmarks.

        Args:
            landmarks: Full MediaPipe landmark list.

        Returns:
            HeadPoseAngles with yaw, pitch, roll in degrees.
        """
        # Extract 2D image points from landmarks
        image_points = np.array(
            [
                (
                    landmarks[idx].x * self._frame_w,
                    landmarks[idx].y * self._frame_h,
                )
                for idx in POSE_LANDMARK_INDICES
            ],
            dtype=np.float64,
        )

        success, rotation_vector, translation_vector = cv2.solvePnP(
            MODEL_POINTS_3D,
            image_points,
            self._camera_matrix,
            self._dist_coeffs,
            flags=cv2.SOLVEPNP_ITERATIVE,
        )

        if not success:
            logger.debug("solvePnP failed for head pose estimation")
            return HeadPoseAngles()

        # Convert rotation vector to rotation matrix
        rotation_matrix, _ = cv2.Rodrigues(rotation_vector)

        # Decompose rotation matrix into Euler angles
        yaw, pitch, roll = self._rotation_matrix_to_euler(rotation_matrix)

        return HeadPoseAngles(
            yaw=round(yaw, 1),
            pitch=round(pitch, 1),
            roll=round(roll, 1),
        )

    @staticmethod
    def _rotation_matrix_to_euler(R: np.ndarray) -> tuple:
        """
        Extract Euler angles (yaw, pitch, roll) from a rotation matrix.

        Uses the ZYX convention (aerospace sequence).

        Returns:
            Tuple of (yaw, pitch, roll) in degrees.
        """
        sy = math.sqrt(R[0, 0] ** 2 + R[1, 0] ** 2)

        singular = sy < 1e-6

        if not singular:
            pitch = math.atan2(R[2, 1], R[2, 2])
            yaw = math.atan2(-R[2, 0], sy)
            roll = math.atan2(R[1, 0], R[0, 0])
        else:
            pitch = math.atan2(-R[1, 2], R[1, 1])
            yaw = math.atan2(-R[2, 0], sy)
            roll = 0.0

        # Convert radians to degrees
        return (
            math.degrees(yaw),
            math.degrees(pitch),
            math.degrees(roll),
        )
