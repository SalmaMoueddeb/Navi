"""
Session manager for network-based frame ingestion.

Manages active phone camera streaming sessions and their
corresponding processing pipelines.
"""

import asyncio
import threading
from typing import Dict, Optional

from camera.network_stream import NetworkFrameProvider
from tracking.aggregator import TrackingAggregator, emit_summary
from utils import logger


class StreamingSession:
    """Represents an active phone-to-backend streaming session."""

    def __init__(self, session_id: str, frame_provider: NetworkFrameProvider):
        self.session_id = session_id
        self.frame_provider = frame_provider
        self.aggregator = TrackingAggregator(window_duration_sec=1.0)
        self.is_active = True

    def stop(self):
        """Stop the session and clean up resources."""
        self.is_active = False
        self.frame_provider.release()
        self.aggregator.clear_session(self.session_id)
        logger.info(f"Session {self.session_id} stopped")


class NetworkSessionManager:
    """
    Manages multiple concurrent phone streaming sessions.
    
    Each session has its own NetworkFrameProvider and processes
    frames through the existing detection/tracking pipeline.
    """

    def __init__(self):
        self._sessions: Dict[str, StreamingSession] = {}
        self._lock = asyncio.Lock()

    async def create_session(self, session_id: str, settings) -> StreamingSession:
        """Create a new streaming session."""
        async with self._lock:
            if session_id in self._sessions:
                logger.warning(f"Session {session_id} already exists, returning existing")
                return self._sessions[session_id]

            frame_provider = NetworkFrameProvider(session_id, settings)
            frame_provider.open()
            
            session = StreamingSession(session_id, frame_provider)
            self._sessions[session_id] = session
            
            logger.info(f"Created streaming session: {session_id}")
            return session

    async def get_session(self, session_id: str) -> Optional[StreamingSession]:
        """Get an existing session."""
        async with self._lock:
            return self._sessions.get(session_id)

    async def close_session(self, session_id: str):
        """Close and remove a session."""
        async with self._lock:
            session = self._sessions.pop(session_id, None)
            if session:
                session.stop()
                logger.info(f"Closed session: {session_id}")

    async def close_all(self):
        """Close all active sessions."""
        async with self._lock:
            for session in self._sessions.values():
                session.stop()
            self._sessions.clear()
            logger.info("All streaming sessions closed")

    @property
    def active_session_count(self) -> int:
        """Get the number of active sessions."""
        return len(self._sessions)

    def get_session_ids(self) -> list:
        """Get list of active session IDs."""
        return list(self._sessions.keys())


# Global session manager instance
network_session_manager = NetworkSessionManager()
