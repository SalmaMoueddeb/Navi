"""
Network-based frame ingestion for mobile phone camera streaming.

Receives frames pushed from mobile app via WebSocket, decodes them,
and feeds them into the existing pipeline through the FrameProvider interface.
"""

import asyncio
import time
import uuid
from collections import deque
from dataclasses import dataclass
from typing import Generator, Optional

import cv2
import numpy as np

from config import CameraSettings
from utils import logger


@dataclass
class RawFrame:
    """A raw captured frame with metadata."""

    frame: np.ndarray
    frame_id: int
    timestamp: float
    session_id: str


class NetworkFrameBuffer:
    """
    Thread-safe buffer for frames received from network.
    
    Stores decoded frames in a bounded deque and provides
    an iterator interface compatible with FrameProvider.
    """

    def __init__(self, session_id: str, max_size: int = 30):
        self.session_id = session_id
        self._buffer = deque(maxlen=max_size)
        self._lock = asyncio.Lock()
        self._frame_id = 0
        self._is_active = True
        self._frame_width = 640
        self._frame_height = 480
        self._dropped_count = 0

    async def push_frame(self, frame_bytes: bytes, timestamp: float) -> bool:
        """
        Decode and add a frame to the buffer.
        
        Args:
            frame_bytes: JPEG-encoded frame data
            timestamp: Frame capture timestamp
            
        Returns:
            True if frame was successfully added, False otherwise
        """
        if not self._is_active:
            return False

        try:
            # Decode JPEG bytes to numpy array
            nparr = np.frombuffer(frame_bytes, np.uint8)
            frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
            
            if frame is None:
                logger.warning("Failed to decode frame")
                self._dropped_count += 1
                return False

            async with self._lock:
                self._frame_id += 1
                self._frame_width = frame.shape[1]
                self._frame_height = frame.shape[0]
                
                raw_frame = RawFrame(
                    frame=frame,
                    frame_id=self._frame_id,
                    timestamp=timestamp,
                    session_id=self.session_id,
                )
                self._buffer.append(raw_frame)
                
            return True

        except Exception as e:
            logger.error(f"Error decoding frame: {e}")
            self._dropped_count += 1
            return False

    async def get_frame(self) -> Optional[RawFrame]:
        """Get the next available frame from buffer."""
        async with self._lock:
            if self._buffer:
                return self._buffer.popleft()
        return None

    def stop(self):
        """Mark buffer as inactive."""
        self._is_active = False
        logger.info(
            f"Session {self.session_id} ending: "
            f"{self._frame_id} frames received, "
            f"{self._dropped_count} frames dropped"
        )

    @property
    def frame_width(self) -> int:
        return self._frame_width

    @property
    def frame_height(self) -> int:
        return self._frame_height

    @property
    def is_active(self) -> bool:
        return self._is_active


class NetworkFrameProvider:
    """
    Frame provider that receives frames from network instead of webcam.
    
    Compatible with the existing FrameProvider interface, allowing
    drop-in replacement in the pipeline.
    """

    def __init__(self, session_id: str, settings: CameraSettings):
        self._settings = settings
        self._session_id = session_id
        self._buffer = NetworkFrameBuffer(session_id)
        self._is_open = False

    @property
    def session_id(self) -> str:
        return self._session_id

    @property
    def frame_width(self) -> int:
        return self._buffer.frame_width

    @property
    def frame_height(self) -> int:
        return self._buffer.frame_height

    def open(self) -> bool:
        """Mark provider as ready to receive frames."""
        self._is_open = True
        logger.info(f"NetworkFrameProvider started, session_id={self._session_id}")
        return True

    async def push_frame(self, frame_bytes: bytes, timestamp: float) -> bool:
        """Push a frame from the network into the buffer."""
        return await self._buffer.push_frame(frame_bytes, timestamp)

    async def read_frame(self) -> Optional[RawFrame]:
        """Read the next available frame."""
        return await self._buffer.get_frame()

    def frames(self) -> Generator[RawFrame, None, None]:
        """
        Generator that yields frames continuously from network stream.
        
        Note: This is a synchronous generator wrapping async operations,
        suitable for use in the existing synchronous pipeline.
        """
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        
        try:
            while self._is_open and self._buffer.is_active:
                # Wait for frame with timeout
                try:
                    frame = loop.run_until_complete(
                        asyncio.wait_for(self._buffer.get_frame(), timeout=0.1)
                    )
                    if frame is not None:
                        yield frame
                except asyncio.TimeoutError:
                    # No frame available, continue waiting
                    continue
        finally:
            loop.close()

    @property
    def is_open(self) -> bool:
        return self._is_open and self._buffer.is_active

    def release(self) -> None:
        """Stop receiving frames and clean up."""
        self._is_open = False
        self._buffer.stop()

    def __enter__(self) -> "NetworkFrameProvider":
        self.open()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.release()
