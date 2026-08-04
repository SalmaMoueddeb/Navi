"""
Gemini pacing / 429 cooldown so free-tier RPM is not burned by the plan loop.
"""

import os
import sys
import time

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)

import gemini_client  # noqa: E402
import config  # noqa: E402


@pytest.fixture(autouse=True)
def _reset():
    gemini_client.reset_throttle_for_tests()
    yield
    gemini_client.reset_throttle_for_tests()


def test_agent5_6_8_default_on(monkeypatch):
    monkeypatch.setattr(config, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(config, "AGENT5_USE_GEMINI", "1")
    monkeypatch.setattr(config, "AGENT6_USE_GEMINI", "1")
    monkeypatch.setattr(config, "AGENT8_USE_GEMINI", "1")
    assert gemini_client.gemini_configured_for("agent5") is True
    assert gemini_client.gemini_configured_for("agent6") is True
    assert gemini_client.gemini_configured_for("agent8") is True


def test_agent5_opt_out(monkeypatch):
    monkeypatch.setattr(config, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(config, "AGENT5_USE_GEMINI", "0")
    assert gemini_client.gemini_configured_for("agent5") is False


def test_cooldown_hides_configured(monkeypatch):
    monkeypatch.setattr(config, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(config, "AGENT8_USE_GEMINI", "1")
    assert gemini_client.gemini_configured_for("agent8") is True
    gemini_client._enter_cooldown(30)
    assert gemini_client.gemini_cooling_down() is True
    assert gemini_client.gemini_configured_for("agent8") is False


def test_retry_delay_parsed_from_error():
    class Fake429(Exception):
        pass

    exc = Fake429("Please retry in 22.21579243s.")
    assert abs(gemini_client._retry_delay_seconds(exc) - 22.21579243) < 0.01


def test_min_interval_paces_calls(monkeypatch):
    monkeypatch.setattr(config, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(config, "GEMINI_MIN_INTERVAL_S", 0.15)
    monkeypatch.setattr(config, "GEMINI_COOLDOWN_AFTER_429_S", 60)

    calls = []

    class FakeModels:
        def generate_content(self, **kwargs):
            calls.append(time.monotonic())

            class R:
                text = '{"ok": true}'
                candidates = None

            return R()

    class FakeClient:
        def __init__(self, *a, **k):
            self.models = FakeModels()

    class FakeTypes:
        class Part:
            @staticmethod
            def from_text(text):
                return text

            @staticmethod
            def from_bytes(data, mime_type):
                return data

        class GenerateContentConfig:
            def __init__(self, **kwargs):
                self.kwargs = kwargs

    fake_genai = type(sys)("google.genai")
    fake_genai.Client = FakeClient
    fake_types_mod = type(sys)("google.genai.types")
    for name, val in FakeTypes.__dict__.items():
        if not name.startswith("_"):
            setattr(fake_types_mod, name, val)

    monkeypatch.setitem(sys.modules, "google", type(sys)("google"))
    monkeypatch.setitem(sys.modules, "google.genai", fake_genai)
    monkeypatch.setitem(sys.modules, "google.genai.types", fake_types_mod)
    # Make `from google import genai` work
    sys.modules["google"].genai = fake_genai

    t0 = time.monotonic()
    gemini_client.complete_json("sys", "user1", agent="agent8")
    gemini_client.complete_json("sys", "user2", agent="agent8")
    elapsed = time.monotonic() - t0
    assert len(calls) == 2
    assert elapsed >= 0.14
    assert calls[1] - calls[0] >= 0.14
