"""
Agent 5 Gemini-first → Mistral fallback (Agent 8 control shape).
"""

import os
import sys
from unittest.mock import MagicMock

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))


@pytest.fixture
def agent_llm(monkeypatch):
    """Agent with LLM mode on; search disabled; no real network."""
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: False)
    monkeypatch.setenv("LLM_PROVIDER", "auto")
    # Ensure constructor sees a Mistral key for fallback path.
    monkeypatch.setenv("MISTRAL_API_KEY", "test-key")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    # Pretend Gemini is available unless a test overrides.
    fake_gemini = MagicMock()
    fake_gemini.gemini_configured_for.return_value = True
    fake_gemini.gemini_cooling_down.return_value = False
    monkeypatch.setitem(sys.modules, "gemini_client", fake_gemini)

    from agent5 import Agent5

    a = Agent5(use_llm=True)
    a.mistral_api_key = "test-key"
    a._gemini_available = True
    a.provider = "auto"
    return a, fake_gemini, agent5_module


def test_gemini_success_skips_mistral(agent_llm, monkeypatch):
    agent, fake_gemini, agent5_module = agent_llm
    fake_gemini.complete_json.return_value = {
        "status": "feasible",
        "intent_type": "direct_navigation",
        "target_site": "boulanger.com",
        "task_description": "search_general",
        "parameters": {"query": "aspirateur"},
        "confidence": 0.9,
        "message_for_user": None,
        "proposed_options": [],
    }

    mistral_called = {"n": 0}

    def boom(*_a, **_k):
        mistral_called["n"] += 1
        raise AssertionError("Mistral should not be called when Gemini succeeds")

    monkeypatch.setattr(agent, "_handle_with_mistral", boom)

    result = agent._handle_with_llm(
        "va sur boulanger.com", {}, "text", None
    )
    assert result["status"] == "feasible"
    assert result["target_site"] == "boulanger.com"
    assert result.get("_provider") == "gemini"
    assert mistral_called["n"] == 0
    fake_gemini.complete_json.assert_called_once()


def test_gemini_fail_falls_back_to_mistral(agent_llm, monkeypatch):
    agent, fake_gemini, _agent5_module = agent_llm
    fake_gemini.complete_json.side_effect = RuntimeError("gemini down")

    # No Groq in this suite — disable so Gemini failure reaches Mistral.
    fake_groq = MagicMock()
    fake_groq.groq_configured_for.return_value = False
    monkeypatch.setitem(sys.modules, "groq_client", fake_groq)

    monkeypatch.setattr(
        agent,
        "_handle_with_mistral",
        lambda *a, **k: {
            "status": "feasible",
            "intent_type": "specific_task",
            "target_site": "amazon.com",
            "task_description": "buy_product",
            "parameters": {"query": "sac"},
            "confidence": 0.85,
            "message_for_user": None,
            "proposed_options": [],
        },
    )

    result = agent._handle_with_llm("je veux un sac", {}, "text", None)
    assert result["status"] == "feasible"
    assert result.get("_provider") == "mistral"
    assert result["target_site"] == "amazon.com"


def test_force_mistral_skips_gemini(agent_llm, monkeypatch):
    agent, fake_gemini, _ = agent_llm
    agent.provider = "mistral"

    monkeypatch.setattr(
        agent,
        "_handle_with_mistral",
        lambda *a, **k: {
            "status": "needs_clarification",
            "intent_type": "vague_task",
            "target_site": None,
            "task_description": "buy_backpack",
            "parameters": {},
            "confidence": 0.5,
            "message_for_user": "Quel magasin ?",
            "proposed_options": ["Decathlon", "Amazon"],
        },
    )

    result = agent._handle_with_llm("acheter un sac à dos", {}, "text", None)
    assert result["status"] == "needs_clarification"
    assert result.get("_provider") == "mistral"
    fake_gemini.complete_json.assert_not_called()
