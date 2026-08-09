"""
JSONL file writer for optional tracking data persistence.

Appends one JSON line per frame to a JSONL file.
Thread-safe with buffered writes for performance.
"""

import os
import threading
from typing import Optional

from config import LoggingSettings
from utils import logger


class JsonWriter:
    """
    Writes tracking frame JSON to a JSONL file.

    Thread-safe — can be called from the processing thread
    while the main thread handles other operations.
    """

    def __init__(self, settings: LoggingSettings) -> None:
        self._enabled = settings.jsonl_enabled
        self._path = settings.jsonl_path
        self._file: Optional[object] = None
        self._lock = threading.Lock()
        self._write_count = 0

        if self._enabled:
            self._open()

    def _open(self) -> None:
        """Open the JSONL file for appending."""
        try:
            os.makedirs(os.path.dirname(self._path) or ".", exist_ok=True)
            self._file = open(self._path, "a", encoding="utf-8", buffering=8192)
            logger.info(f"JSONL writer opened: {self._path}")
        except OSError as e:
            logger.error(f"Failed to open JSONL file: {e}")
            self._enabled = False

    def write(self, json_line: str) -> None:
        """
        Write a single JSON line to the file.

        Args:
            json_line: Compact JSON string (no newlines within).
        """
        if not self._enabled or self._file is None:
            return

        with self._lock:
            try:
                self._file.write(json_line + "\n")
                self._write_count += 1

                # Flush periodically to prevent data loss
                if self._write_count % 100 == 0:
                    self._file.flush()
            except OSError as e:
                logger.error(f"JSONL write error: {e}")

    def close(self) -> None:
        """Flush and close the JSONL file."""
        if self._file is not None:
            with self._lock:
                try:
                    self._file.flush()
                    self._file.close()
                    logger.info(
                        f"JSONL writer closed. {self._write_count} lines written."
                    )
                except OSError as e:
                    logger.error(f"JSONL close error: {e}")
                finally:
                    self._file = None

    @property
    def is_enabled(self) -> bool:
        return self._enabled

    @property
    def write_count(self) -> int:
        return self._write_count
