"""
Webcam capture wrapper using OpenCV.

Provides a context-managed interface for acquiring frames
with timestamps and graceful error handling.
"""

import time
from typing import Optional, Tuple

import cv2
import numpy as np

from utils import logger
from config import CameraSettings


class WebcamCapture:
    """
    Thread-safe webcam capture using OpenCV VideoCapture.

    Usage:
        with WebcamCapture(settings) as cam:
            success, frame, ts = cam.read()
    """

    def __init__(self, settings: CameraSettings) -> None:
        self._settings = settings
        self._cap: Optional[cv2.VideoCapture] = None
        self._is_open = False

    def open(self) -> bool:
        """Open the webcam device and configure capture parameters."""
        self._cap = cv2.VideoCapture(self._settings.device)
        if not self._cap.isOpened():
            logger.error(
                f"Failed to open camera device {self._settings.device}"
            )
            return False

        self._cap.set(cv2.CAP_PROP_FRAME_WIDTH, self._settings.width)
        self._cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self._settings.height)
        self._cap.set(cv2.CAP_PROP_FPS, self._settings.fps)

        actual_w = int(self._cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        actual_h = int(self._cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        actual_fps = self._cap.get(cv2.CAP_PROP_FPS)

        logger.info(
            f"Camera opened: device={self._settings.device}, "
            f"resolution={actual_w}x{actual_h}, fps={actual_fps:.1f}"
        )
        self._is_open = True
        return True

    def read(self) -> Tuple[bool, Optional[np.ndarray], float]:
        """
        Read a single frame from the webcam.

        Returns:
            Tuple of (success, frame, timestamp).
            If the read fails, frame is None.
        """
        if not self._is_open or self._cap is None:
            return False, None, time.time()

        timestamp = time.time()
        success, frame = self._cap.read()

        if not success:
            logger.warning("Frame capture failed (dropped frame)")
            return False, None, timestamp

        return True, frame, timestamp

    @property
    def is_open(self) -> bool:
        """Check if the camera is currently open."""
        return self._is_open and self._cap is not None and self._cap.isOpened()

    @property
    def frame_width(self) -> int:
        """Get actual frame width."""
        if self._cap is not None:
            return int(self._cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        return self._settings.width

    @property
    def frame_height(self) -> int:
        """Get actual frame height."""
        if self._cap is not None:
            return int(self._cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        return self._settings.height

    def release(self) -> None:
        """Release the webcam device."""
        if self._cap is not None:
            self._cap.release()
            self._is_open = False
            logger.info("Camera released")

    def __enter__(self) -> "WebcamCapture":
        self.open()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.release()
