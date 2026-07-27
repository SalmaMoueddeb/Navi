"""
Landmark extraction module.

Extracts specific landmark subsets from the 478-point face mesh
for EAR computation, eye center, and eyelid contour tracking.
"""

from typing import List, Tuple

from models.eye_data import EyeLandmarks
from utils import logger

# ========================================================================
# MediaPipe Face Mesh landmark indices for eye tracking
# ========================================================================

# Landmarks for EAR (Eye Aspect Ratio) computation — 6 points per eye
# Order: [outer_corner, upper_1, upper_2, inner_corner, lower_2, lower_1]
LEFT_EYE_EAR_INDICES = [362, 385, 387, 263, 373, 380]
RIGHT_EYE_EAR_INDICES = [33, 160, 158, 133, 153, 144]

# Full eyelid contour for center computation
LEFT_EYE_CONTOUR_INDICES = [
    362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398,
]
RIGHT_EYE_CONTOUR_INDICES = [
    33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
]


class LandmarkDetector:
    """
    Extracts eye-specific landmarks from the full 478-point face mesh.

    All coordinates are returned normalized to [0.0, 1.0].
    """

    @staticmethod
    def extract_eye_landmarks(
        landmarks: list,
        ear_indices: List[int],
        contour_indices: List[int],
    ) -> EyeLandmarks:
        """
        Extract EAR points and contour points for a single eye.

        Args:
            landmarks: Full 478-point landmark list from MediaPipe.
            ear_indices: 6 landmark indices for EAR calculation.
            contour_indices: Full eyelid contour indices.

        Returns:
            EyeLandmarks with normalized coordinates.
        """
        ear_points = []
        for idx in ear_indices:
            lm = landmarks[idx]
            ear_points.append((lm.x, lm.y))

        contour_points = []
        for idx in contour_indices:
            lm = landmarks[idx]
            contour_points.append((lm.x, lm.y))

        # Compute eye center as mean of contour points
        if contour_points:
            cx = sum(p[0] for p in contour_points) / len(contour_points)
            cy = sum(p[1] for p in contour_points) / len(contour_points)
            center = (cx, cy)
        else:
            center = (0.0, 0.0)

        return EyeLandmarks(
            ear_points=ear_points,
            contour_points=contour_points,
            center=center,
        )

    @staticmethod
    def extract_left_eye(landmarks: list) -> EyeLandmarks:
        """Extract left eye landmarks."""
        return LandmarkDetector.extract_eye_landmarks(
            landmarks, LEFT_EYE_EAR_INDICES, LEFT_EYE_CONTOUR_INDICES
        )

    @staticmethod
    def extract_right_eye(landmarks: list) -> EyeLandmarks:
        """Extract right eye landmarks."""
        return LandmarkDetector.extract_eye_landmarks(
            landmarks, RIGHT_EYE_EAR_INDICES, RIGHT_EYE_CONTOUR_INDICES
        )
