"""
Frame provider that wraps WebcamCapture with frame IDs and session tracking.

Yields RawFrame objects containing the captured frame, a sequential
frame ID, a high-resolution timestamp, and the current session ID.
"""

import uuid
from dataclasses import dataclass
from typing import Generator, Optional

import numpy as np

from camera.webcam import WebcamCapture
from config import CameraSettings
from utils import logger


@dataclass
class RawFrame:
    """A raw captured frame with metadata."""

    frame: np.ndarray
    frame_id: int
    timestamp: float
    session_id: str


class FrameProvider:
    """
    Produces a stream of RawFrame objects from a WebcamCapture instance.

    Each frame is assigned a sequential ID and tied to a session UUID.
    Dropped frames are skipped gracefully without interrupting the stream.
    """

    def __init__(self, settings: CameraSettings) -> None:
        self._settings = settings
        self._session_id = uuid.uuid4().hex[:12]
        self._frame_id = 0
        self._webcam = WebcamCapture(settings)
        self._dropped_count = 0

    @property
    def session_id(self) -> str:
        return self._session_id

    @property
    def frame_width(self) -> int:
        return self._webcam.frame_width

    @property
    def frame_height(self) -> int:
        return self._webcam.frame_height

    def open(self) -> bool:
        """Open the underlying webcam."""
        success = self._webcam.open()
        if success:
            logger.info(f"FrameProvider started, session_id={self._session_id}")
        return success

    def read_frame(self) -> Optional[RawFrame]:
        """
        Read a single frame. Returns None if the frame was dropped.
        """
        success, frame, timestamp = self._webcam.read()

        if not success or frame is None:
            self._dropped_count += 1
            if self._dropped_count % 30 == 0:
                logger.warning(
                    f"Dropped {self._dropped_count} frames total this session"
                )
            return None

        self._frame_id += 1
        return RawFrame(
            frame=frame,
            frame_id=self._frame_id,
            timestamp=timestamp,
            session_id=self._session_id,
        )

    def frames(self) -> Generator[RawFrame, None, None]:
        """
        Generator that yields frames continuously.
        Skips dropped frames and continues until the camera disconnects.
        """
        while self._webcam.is_open:
            raw = self.read_frame()
            if raw is not None:
                yield raw

    @property
    def is_open(self) -> bool:
        return self._webcam.is_open

    def release(self) -> None:
        """Release the webcam and log session stats."""
        logger.info(
            f"Session {self._session_id} ending: "
            f"{self._frame_id} frames captured, "
            f"{self._dropped_count} frames dropped"
        )
        self._webcam.release()

    def __enter__(self) -> "FrameProvider":
        self.open()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.release()
