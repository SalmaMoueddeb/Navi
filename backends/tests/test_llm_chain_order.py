"""
Which provider answers, in which order (OpenRouter Flash → Kimi → …).

Tests are fully mocked — no live API calls.
"""

import os
import sys

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import llm_chain  # noqa: E402


class Tiers:
    def __init__(self):
        self.calls: list[str] = []
        self.broken: set[str] = set()

    def fail(self, *names: str) -> None:
        self.broken.update(names)

    def run(self, name: str):
        self.calls.append(name)
        if name in self.broken:
            raise RuntimeError(f"{name} rate limited")
        return {"ok": name}


@pytest.fixture
def tiers(monkeypatch):
    t = Tiers()

    class FakeOpenRouter:
        @staticmethod
        def openrouter_configured_for(_agent):
            return True

        @staticmethod
        def openrouter_model_flash():
            return "google/gemini-2.5-flash"

        @staticmethod
        def openrouter_model_kimi():
            return "moonshotai/kimi-k2.6"

        @staticmethod
        def complete_json(*_a, **kwargs):
            model = kwargs.get("model") or ""
            if "flash" in model:
                return t.run("openrouter_flash")
            if "kimi" in model:
                return t.run("openrouter_kimi")
            return t.run("openrouter")

    def make(provider):
        mod = type(sys)(f"{provider}_client")
        setattr(mod, f"{provider}_configured_for", lambda _agent: True)
        setattr(mod, f"{provider}_cooling_down", lambda: False)
        mod.complete_json = lambda *_a, **_k: t.run(provider)
        return mod

    monkeypatch.setitem(sys.modules, "openrouter_client", FakeOpenRouter())
    for provider in ("gemini", "groq", "ollama", "nvidia"):
        monkeypatch.setitem(sys.modules, f"{provider}_client", make(provider))
    monkeypatch.setattr(
        llm_chain, "_default_mistral", lambda *_a, **_k: t.run("mistral")
    )
    return t


def call(tiers_obj, **kwargs):
    return llm_chain.complete_json("sys", "user", agent="agent8", tag="[t]", **kwargs)


def call_adapter(tiers_obj, **kwargs):
    return llm_chain.complete_json("sys", "user", agent="agent6", tag="[t]", **kwargs)


def test_the_planner_stops_at_flash(tiers):
    parsed, provider = call(tiers)
    assert provider == "openrouter_flash"
    assert tiers.calls == ["openrouter_flash"]
    assert parsed == {"ok": "openrouter_flash"}


def test_THE_PLANNER_ORDER(tiers):
    tiers.fail("openrouter_flash", "openrouter_kimi", "mistral", "nvidia")
    _, provider = call(tiers)
    assert tiers.calls == [
        "openrouter_flash",
        "openrouter_kimi",
        "mistral",
        "nvidia",
        "ollama",
    ]
    assert provider == "ollama"


def test_flash_then_kimi(tiers):
    tiers.fail("openrouter_flash")
    _, provider = call(tiers)
    assert provider == "openrouter_kimi"
    assert tiers.calls == ["openrouter_flash", "openrouter_kimi"]


def test_adaptation_order_is_agent6_chain():
    # Groq leads Agent 6 (no Gemini key common); OpenRouter then Gemini.
    assert llm_chain.ADAPTATION_ORDER == ("groq", "openrouter", "gemini")
    assert "groq" in llm_chain.ADAPTATION_ORDER
    assert "groq" not in llm_chain.DEFAULT_ORDER


def test_THE_ADAPTER_ORDER_cascades_to_openrouter(tiers):
    tiers.fail("groq")
    _, provider = call_adapter(tiers, order=llm_chain.ADAPTATION_ORDER)
    assert tiers.calls[0] == "groq"
    assert provider in ("openrouter", "openrouter_flash", "gemini")


def test_adapter_starts_with_groq(tiers):
    _, provider = call_adapter(tiers, order=llm_chain.ADAPTATION_ORDER)
    assert provider == "groq"
    assert tiers.calls == ["groq"]


def test_planner_order_has_no_duplicates(tiers):
    assert len(llm_chain.DEFAULT_ORDER) == len(set(llm_chain.DEFAULT_ORDER))
    assert len(llm_chain.ADAPTATION_ORDER) == len(set(llm_chain.ADAPTATION_ORDER))


def test_kimi_is_text_only_flash_is_not(tiers):
    assert "openrouter_kimi" in llm_chain.TEXT_ONLY_PROVIDERS
    assert "openrouter_flash" not in llm_chain.TEXT_ONLY_PROVIDERS


def test_A_SCREENSHOT_SKIPS_KIMI(tiers):
    tiers.fail("openrouter_flash")
    _, provider = call(tiers, skip_text_only=True, images_b64=["AAAA"])
    # flash failed; kimi skipped (text-only); mistral answers
    assert provider == "mistral"
    assert "openrouter_kimi" not in tiers.calls


def test_every_tier_down_returns_none(tiers):
    tiers.fail(
        "openrouter_flash",
        "openrouter_kimi",
        "mistral",
        "nvidia",
        "ollama",
    )
    parsed, provider = call(tiers)
    assert parsed is None
    assert provider == "none"


def test_mistral_model_for_adapter_is_large():
    assert "large" in llm_chain._mistral_model_for("agent6")


def test_order_for_agents():
    assert llm_chain.order_for("agent5") == ("openrouter", "gemini", "mistral")
    assert llm_chain.order_for("agent6") == ("groq", "openrouter", "gemini")
    assert llm_chain.order_for("agent8") == ("openrouter", "gemini", "mistral")
