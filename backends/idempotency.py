"""
Replay protection for mutating routes.

WHY THIS IS NOT OPTIONAL. The mobile client persists everything it must send in
an on-device outbox and retries until the server confirms. The case that makes
this necessary is the ordinary one: the request arrives, the server commits it,
and the response is lost on the way back. The phone cannot tell that from a
request that never landed, so it retries — and without a key, the same
onboarding session is counted twice.

The store is in-process. That is honest about what it is: correct for the
single-instance deployment this backend is written for, and the first thing to
move to Redis if it is ever run behind more than one worker, since two workers
do not share a dict.
"""

import threading
import time
from typing import Any, Optional

import config

_lock = threading.Lock()
_store: dict[tuple[str, str], tuple[float, Any]] = {}


def _purge(now: float) -> None:
    expired = [key for key, (stored_at, _) in _store.items() if now - stored_at > config.IDEMPOTENCY_TTL_SECONDS]
    for key in expired:
        _store.pop(key, None)


def replay(user_id: str, key: Optional[str]) -> Optional[Any]:
    """The stored response for this key, if it has been seen before."""
    if not key:
        return None
    now = time.time()
    with _lock:
        _purge(now)
        entry = _store.get((user_id, key))
        return entry[1] if entry else None


def remember(user_id: str, key: Optional[str], response: Any) -> Any:
    """Store a response so a retry returns it instead of redoing the work."""
    if not key:
        return response
    with _lock:
        _store[(user_id, key)] = (time.time(), response)
    return response


def clear() -> None:
    """Test hook."""
    with _lock:
        _store.clear()
