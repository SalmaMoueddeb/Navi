"""
Near-miss website name correction (Agent 5 + capability_registry).
"""

import os
import sys

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

from agent5 import Agent5  # noqa: E402
from capability_registry import (  # noqa: E402
    looks_like_possible_typosquat,
    suggest_site_correction,
)


@pytest.fixture
def agent(monkeypatch):
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: False)
    return Agent5(use_llm=False)


def test_boulangr_corrects_to_boulanger():
    hit = suggest_site_correction("boulangr")
    assert hit is not None
    assert hit["ambiguous"] is False
    assert hit["corrected"] == "boulanger.com"


def test_boulangr_com_corrects():
    hit = suggest_site_correction("boulangr.com")
    assert hit is not None
    assert hit["corrected"] == "boulanger.com"


def test_exact_boulanger_no_correction():
    assert suggest_site_correction("boulanger.com") is None
    assert suggest_site_correction("boulanger") is None


def test_amazone_corrects_to_amazon():
    hit = suggest_site_correction("amazone.com")
    assert hit is not None
    assert hit["corrected"] == "amazon.com"


def test_typosquat_not_corrected_into_itself():
    assert suggest_site_correction("amazon-secure-login.com") is None
    assert looks_like_possible_typosquat("amazon-secure-login.com") is True


def test_agent5_unique_correction_rewrites_and_announces(agent):
    result = agent._ensure_site_and_confirmation(
        {
            "status": "feasible",
            "intent_type": "direct_navigation",
            "target_site": "boulangr.com",
            "task_description": "search_general",
            "parameters": {},
            "confidence": 0.9,
            "message_for_user": None,
            "proposed_options": [],
        },
        "va sur boulangr",
    )
    assert result["status"] == "feasible"
    assert result["target_site"] == "boulanger.com"
    assert "boulanger.com" in (result.get("message_for_user") or "")
    assert "boulangr" in (result.get("message_for_user") or "").lower()


def test_agent5_ambiguous_asks_with_chips(agent, monkeypatch):
    """Force two equal-distance candidates to exercise the clarify path."""
    import capability_registry as reg

    def fake_suggest(raw):
        return {
            "original": "amaz",
            "corrected": None,
            "ambiguous": True,
            "candidates": ["amazon.com", "decathlon.com"],
        }

    monkeypatch.setattr(reg, "suggest_site_correction", fake_suggest)
    monkeypatch.setattr(
        sys.modules["agent5"], "suggest_site_correction", fake_suggest
    )

    result = agent._ensure_site_and_confirmation(
        {
            "status": "feasible",
            "intent_type": "direct_navigation",
            "target_site": "amaz.example",
            "task_description": "search_general",
            "parameters": {},
            "confidence": 0.9,
            "message_for_user": None,
            "proposed_options": [],
        },
        "va sur amaz",
    )
    assert result["status"] == "needs_clarification"
    assert "amazon.com" in result["proposed_options"]
    assert result["status"] != "feasible"
