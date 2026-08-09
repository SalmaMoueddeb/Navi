"""
Chat reply streaming prefers Groq when configured, else Mistral.
"""

from __future__ import annotations

import os
import sys
from unittest.mock import MagicMock

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)


def test_stream_chat_reply_uses_groq(monkeypatch):
    import routers.chat as chat_mod

    fake_groq = MagicMock()
    fake_groq.chat_uses_groq.return_value = True
    fake_groq.stream_chat.return_value = iter(["Salut", " !"])
    monkeypatch.setitem(sys.modules, "groq_client", fake_groq)

    def boom_mistral():
        raise AssertionError("Mistral must not run when Groq succeeds")

    monkeypatch.setattr(chat_mod, "_mistral_client", boom_mistral)

    chunks: list[str] = []
    events = list(
        chat_mod._stream_chat_reply(
            [{"role": "user", "content": "hi"}],
            buffer_for_clamp=False,
            reply_chunks=chunks,
        )
    )

    assert any("Salut" in e for e in events)
    assert any("!" in e for e in events)
    fake_groq.stream_chat.assert_called_once()


def test_stream_chat_reply_falls_back_to_mistral(monkeypatch):
    import routers.chat as chat_mod

    fake_groq = MagicMock()
    fake_groq.chat_uses_groq.return_value = True
    fake_groq.stream_chat.side_effect = RuntimeError("groq 429")
    monkeypatch.setitem(sys.modules, "groq_client", fake_groq)

    class FakeDelta:
        content = "ok"

    class FakeChoice:
        delta = FakeDelta()

    class FakeChunk:
        data = MagicMock(choices=[FakeChoice()])

    fake_client = MagicMock()
    fake_client.chat.stream.return_value = [FakeChunk()]
    monkeypatch.setattr(chat_mod, "_mistral_client", lambda: fake_client)

    slot = MagicMock()
    slot.__enter__ = MagicMock(return_value=None)
    slot.__exit__ = MagicMock(return_value=None)
    monkeypatch.setitem(
        sys.modules,
        "mistral_client",
        MagicMock(mistral_slot=lambda: slot),
    )

    # Re-import path: mistral_slot is imported inside the helper.
    import mistral_client as mc

    monkeypatch.setattr(mc, "mistral_slot", lambda: slot)

    chunks: list[str] = []
    events = list(
        chat_mod._stream_chat_reply(
            [{"role": "user", "content": "hi"}],
            buffer_for_clamp=False,
            reply_chunks=chunks,
        )
    )

    assert any("ok" in e for e in events)
    fake_client.chat.stream.assert_called_once()
