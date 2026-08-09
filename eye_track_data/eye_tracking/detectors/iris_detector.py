"""
Iris detection using MediaPipe refined landmarks (indices 468-477).

Extracts iris center and ring points for both eyes from the
478-point face mesh when refine_landmarks=True.
"""

from typing import List, Tuple

from models.eye_data import IrisData
from utils import euclidean_distance

# ========================================================================
# Iris landmark indices (refined mesh — 478 points)
# ========================================================================

# Left iris (5 points)
LEFT_IRIS_CENTER = 468
LEFT_IRIS_RING = [469, 470, 471, 472]

# Right iris (5 points)
RIGHT_IRIS_CENTER = 473
RIGHT_IRIS_RING = [474, 475, 476, 477]


class IrisDetector:
    """
    Extracts iris landmarks from the refined 478-point face mesh.

    Returns IrisData with center, ring points, and estimated radius.
    """

    @staticmethod
    def extract_iris(
        landmarks: list,
        center_idx: int,
        ring_indices: List[int],
    ) -> IrisData:
        """
        Extract iris data for a single eye.

        Args:
            landmarks: Full 478-point landmark list.
            center_idx: Index of the iris center landmark.
            ring_indices: Indices of the 4 iris ring landmarks.

        Returns:
            IrisData with normalized coordinates.
        """
        if center_idx >= len(landmarks):
            return IrisData()

        center_lm = landmarks[center_idx]
        center = (center_lm.x, center_lm.y)

        ring = []
        for idx in ring_indices:
            if idx < len(landmarks):
                lm = landmarks[idx]
                ring.append((lm.x, lm.y))

        # Estimate iris radius as mean distance from center to ring points
        radius = 0.0
        if ring:
            distances = [euclidean_distance(center, p) for p in ring]
            radius = sum(distances) / len(distances)

        return IrisData(center=center, ring=ring, radius=radius)

    @staticmethod
    def extract_left_iris(landmarks: list) -> IrisData:
        """Extract left eye iris landmarks."""
        return IrisDetector.extract_iris(
            landmarks, LEFT_IRIS_CENTER, LEFT_IRIS_RING
        )

    @staticmethod
    def extract_right_iris(landmarks: list) -> IrisData:
        """Extract right eye iris landmarks."""
        return IrisDetector.extract_iris(
            landmarks, RIGHT_IRIS_CENTER, RIGHT_IRIS_RING
        )
