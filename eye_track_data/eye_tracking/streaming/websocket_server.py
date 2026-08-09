"""
WebSocket server for real-time tracking data broadcast.

Manages connected clients and broadcasts each TrackingFrame
JSON message to all active connections.
"""

import asyncio
from typing import Set

from fastapi import WebSocket, WebSocketDisconnect

from utils import logger


class WebSocketManager:
    """
    Manages WebSocket connections and broadcasts messages.

    Thread-safe via asyncio lock for connection management.
    """

    def __init__(self) -> None:
        self._connections: Set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket) -> None:
        """Accept and register a new WebSocket connection."""
        await websocket.accept()
        async with self._lock:
            self._connections.add(websocket)
        logger.info(
            f"WebSocket client connected. "
            f"Active connections: {len(self._connections)}"
        )

    async def disconnect(self, websocket: WebSocket) -> None:
        """Remove a disconnected WebSocket client."""
        async with self._lock:
            self._connections.discard(websocket)
        logger.info(
            f"WebSocket client disconnected. "
            f"Active connections: {len(self._connections)}"
        )

    async def broadcast(self, message: str) -> None:
        """
        Send a text message to all connected clients.

        Disconnected clients are removed automatically.
        """
        if not self._connections:
            return

        disconnected = []
        async with self._lock:
            connections = list(self._connections)

        for ws in connections:
            try:
                await ws.send_text(message)
            except Exception:
                disconnected.append(ws)

        if disconnected:
            async with self._lock:
                for ws in disconnected:
                    self._connections.discard(ws)
            logger.debug(f"Removed {len(disconnected)} dead connections")

    @property
    def connection_count(self) -> int:
        """Number of active WebSocket connections."""
        return len(self._connections)
