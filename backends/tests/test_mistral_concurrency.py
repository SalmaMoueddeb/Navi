"""
Six agents, one Mistral workspace — so they must not all talk at once.

WHAT WENT WRONG. `NaviBrowserAgent.start()` fires Agent 6's page analysis without
awaiting it and enters the planner loop immediately, by design. Add a user typing
in the dock and four or five large-model calls are in flight together. The result:

    SDKError: API error occurred: Status 429.
    Body: {"message":"Rate limit exceeded","type":"rate_limited","code":"1300"}

THE CORRECTION THAT MATTERS. Rate limits are applied per WORKSPACE, not per API
key, so giving each agent its own key does not raise the ceiling. Not firing them
simultaneously does. These assertions are about the gate that flattens the burst.

WHY THE GATE WRAPS `complete` RATHER THAN LIVING AT THE CALL SITES. There are six
of them across five files, and a gate you have to remember is a gate that gets
forgotten the first time someone adds a seventh agent.
"""

import os
import sys
import threading
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import mistral_client  # noqa: E402


class FakeChat:
    """Records how many completions overlap in time."""

    def __init__(self, hold_s=0.05):
        self.hold_s = hold_s
        self.live = 0
        self.peak = 0
        self.calls = 0
        self._lock = threading.Lock()

    def complete(self, *_args, **_kwargs):
        with self._lock:
            self.live += 1
            self.calls += 1
            self.peak = max(self.peak, self.live)
        try:
            time.sleep(self.hold_s)
            return "ok"
        finally:
            with self._lock:
                self.live -= 1

    def stream(self, *_args, **_kwargs):
        return iter(["a", "b"])


class FakeClient:
    def __init__(self, hold_s=0.05):
        self.chat = FakeChat(hold_s)
        self.audio = "untouched"


def gated(client):
    return mistral_client._GatedClient(client)


def run_concurrently(fn, n):
    threads = [threading.Thread(target=fn) for _ in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()


# --- the lock --------------------------------------------------------------


def test_completions_never_exceed_the_limit(monkeypatch):
    """THE assertion. Eight callers, and never more than the cap in flight."""
    monkeypatch.setattr(mistral_client, "_slots", threading.BoundedSemaphore(2))

    raw = FakeClient()
    client = gated(raw)

    run_concurrently(lambda: client.chat.complete(model="m"), 8)

    assert raw.chat.calls == 8, "every call must still happen"
    assert raw.chat.peak <= 2, f"{raw.chat.peak} calls overlapped; the gate leaked"


def test_the_slot_is_released_when_a_call_raises():
    """
    A leaked slot is worse than no gate: the next call blocks until the queue
    timeout and the whole pipeline stalls. The `finally` in `mistral_slot` is
    what this asserts.
    """
    before = mistral_client._slots._value

    class Boom:
        def complete(self, *_a, **_k):
            raise RuntimeError("model exploded")

    class Client:
        chat = Boom()

    with pytest.raises(RuntimeError, match="model exploded"):
        gated(Client()).chat.complete()

    assert mistral_client._slots._value == before, "the slot was not released"


def test_waiting_for_a_slot_times_out_rather_than_hanging():
    """
    A bounded wait means a leak surfaces as a clear error. `browser_planner`
    turns any exception into a retryable `type:"error"`, so this degrades the way
    an outage does instead of hanging the request.
    """
    exhausted = threading.BoundedSemaphore(1)
    exhausted.acquire()

    original_slots = mistral_client._slots
    original_timeout = mistral_client.QUEUE_TIMEOUT_S
    mistral_client._slots = exhausted
    mistral_client.QUEUE_TIMEOUT_S = 0
    try:
        with pytest.raises(RuntimeError, match="Timed out"):
            with mistral_client.mistral_slot():
                pass
    finally:
        mistral_client._slots = original_slots
        mistral_client.QUEUE_TIMEOUT_S = original_timeout


# --- the proxy must be invisible -------------------------------------------


def test_the_wrapper_passes_arguments_and_result_through():
    seen = {}

    class Chat:
        def complete(self, *args, **kwargs):
            seen["args"] = args
            seen["kwargs"] = kwargs
            return "the reply"

    class Client:
        chat = Chat()

    result = gated(Client()).chat.complete("positional", model="m", temperature=0.1)

    assert result == "the reply"
    assert seen["args"] == ("positional",)
    assert seen["kwargs"] == {"model": "m", "temperature": 0.1}


def test_everything_other_than_complete_still_reaches_the_sdk():
    """
    The SDK's layout has already moved once (see `_IMPORT_CANDIDATES`). A proxy
    that hid `audio` or `stream` would break Voxtral and the chat stream in a way
    that looks like an outage.
    """
    raw = FakeClient()
    client = gated(raw)

    assert client.audio == "untouched"
    assert list(client.chat.stream()) == ["a", "b"]


def test_streaming_is_not_gated_by_the_wrapper():
    """
    Deliberate, and the reason `mistral_slot` is public. `chat.stream` returns
    before any token arrives, so wrapping the call would release the slot
    immediately and gate nothing. `routers/chat.py` holds the slot across the
    iteration instead.
    """
    import inspect

    source = inspect.getsource(mistral_client._GatedChat)
    assert "def complete" in source
    assert "def stream" not in source, "stream must fall through to __getattr__"

    import routers.chat as chat_router

    turn_source = inspect.getsource(chat_router._stream_turn)
    assert "mistral_slot()" in turn_source, "the stream must hold a slot itself"


# --- configuration ---------------------------------------------------------


def test_the_limit_is_configurable_and_never_below_one():
    """A misconfigured 0 would deadlock every call rather than slow it down."""
    assert mistral_client._int_env("NAVI_NOT_SET_ANYWHERE", 2) == 2
    assert mistral_client.MAX_CONCURRENCY >= 1

    os.environ["NAVI_TEST_CONCURRENCY"] = "0"
    try:
        assert mistral_client._int_env("NAVI_TEST_CONCURRENCY", 2) == 1
    finally:
        del os.environ["NAVI_TEST_CONCURRENCY"]

    os.environ["NAVI_TEST_CONCURRENCY"] = "not-a-number"
    try:
        assert mistral_client._int_env("NAVI_TEST_CONCURRENCY", 3) == 3
    finally:
        del os.environ["NAVI_TEST_CONCURRENCY"]
