"""
Shared utility functions for the Eye Tracking Module.
"""

import logging
import math
from typing import Sequence, Tuple

import numpy as np


def setup_logging(level: int = logging.INFO) -> logging.Logger:
    """Configure and return the module-level logger."""
    logger = logging.getLogger("eye_tracking")
    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter(
            "[%(asctime)s] %(levelname)s %(name)s: %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)
    logger.setLevel(level)
    return logger


logger = setup_logging()


def euclidean_distance(
    p1: Sequence[float], p2: Sequence[float]
) -> float:
    """Compute Euclidean distance between two 2D or 3D points."""
    return math.sqrt(sum((a - b) ** 2 for a, b in zip(p1, p2)))


def normalize_vector(v: Sequence[float]) -> Tuple[float, ...]:
    """Normalize a vector to unit length. Returns zero vector if magnitude is 0."""
    mag = math.sqrt(sum(x ** 2 for x in v))
    if mag < 1e-9:
        return tuple(0.0 for _ in v)
    return tuple(x / mag for x in v)


def clamp(value: float, min_val: float = 0.0, max_val: float = 1.0) -> float:
    """Clamp a value to the given range."""
    return max(min_val, min(max_val, value))


def landmarks_to_np(
    landmarks, indices: list[int], img_w: int = 1, img_h: int = 1
) -> np.ndarray:
    """
    Extract specific landmarks as a numpy array.

    Args:
        landmarks: MediaPipe NormalizedLandmarkList.
        indices: List of landmark indices to extract.
        img_w: Image width for denormalization (use 1 for normalized coords).
        img_h: Image height for denormalization (use 1 for normalized coords).

    Returns:
        np.ndarray of shape (len(indices), 2) with (x, y) coordinates.
    """
    points = []
    for idx in indices:
        lm = landmarks[idx]
        points.append([lm.x * img_w, lm.y * img_h])
    return np.array(points, dtype=np.float64)


def landmarks_to_np_3d(
    landmarks, indices: list[int], img_w: int = 1, img_h: int = 1
) -> np.ndarray:
    """
    Extract specific landmarks as a 3D numpy array.

    Returns:
        np.ndarray of shape (len(indices), 3) with (x, y, z) coordinates.
    """
    points = []
    for idx in indices:
        lm = landmarks[idx]
        points.append([lm.x * img_w, lm.y * img_h, lm.z * img_w])
    return np.array(points, dtype=np.float64)
