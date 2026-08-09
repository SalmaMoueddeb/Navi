"""
Abstract publisher and concrete implementations.

Provides an abstraction layer for message publishing,
allowing easy swapping between WebSocket, Redis, and Kafka backends.
"""

import asyncio
from abc import ABC, abstractmethod

from streaming.websocket_server import WebSocketManager
from utils import logger


class Publisher(ABC):
    """Abstract base class for message publishers."""

    @abstractmethod
    async def publish(self, message: str) -> None:
        """Publish a message to downstream consumers."""
        ...

    @abstractmethod
    async def close(self) -> None:
        """Gracefully close the publisher."""
        ...


class WebSocketPublisher(Publisher):
    """Publishes messages via WebSocket broadcast."""

    def __init__(self, ws_manager: WebSocketManager) -> None:
        self._ws_manager = ws_manager

    async def publish(self, message: str) -> None:
        """Broadcast message to all connected WebSocket clients."""
        await self._ws_manager.broadcast(message)

    async def close(self) -> None:
        """No cleanup required for WebSocket publisher."""
        logger.info("WebSocketPublisher closed")


class RedisPublisher(Publisher):
    """
    Publishes messages to Redis Streams.

    Stub implementation — uncomment and configure to use.
    """

    def __init__(self, stream_name: str = "eye_tracking") -> None:
        self._stream_name = stream_name
        self._client = None
        logger.info(
            f"RedisPublisher initialized (stub) for stream: {stream_name}"
        )

    async def publish(self, message: str) -> None:
        """Publish to Redis Stream (stub)."""
        # To enable:
        # import redis.asyncio as redis
        # self._client = redis.Redis()
        # await self._client.xadd(self._stream_name, {"data": message})
        pass

    async def close(self) -> None:
        if self._client:
            await self._client.close()
        logger.info("RedisPublisher closed")


class KafkaPublisher(Publisher):
    """
    Publishes messages to Kafka topic.

    Stub implementation — uncomment and configure to use.
    """

    def __init__(self, topic: str = "eye_tracking") -> None:
        self._topic = topic
        self._producer = None
        logger.info(
            f"KafkaPublisher initialized (stub) for topic: {topic}"
        )

    async def publish(self, message: str) -> None:
        """Publish to Kafka topic (stub)."""
        # To enable:
        # from aiokafka import AIOKafkaProducer
        # self._producer = AIOKafkaProducer(...)
        # await self._producer.send(self._topic, message.encode())
        pass

    async def close(self) -> None:
        if self._producer:
            await self._producer.stop()
        logger.info("KafkaPublisher closed")
