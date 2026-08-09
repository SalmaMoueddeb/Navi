"""
Agent 6 admit → Gemini → Mistral → sanitize → schema (Agent 8 control shape).
"""

import importlib
import importlib.util
import os
import sys
from unittest.mock import MagicMock

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AGENT6_DIR = os.path.join(BACKENDS_DIR, "Agent6")

if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)


def _restore_backends_config():
    """Agent6/analyzer imports local `config`; put unified backends.config back."""
    sys.modules.pop("config", None)
    if AGENT6_DIR in sys.path:
        sys.path.remove(AGENT6_DIR)
    if BACKENDS_DIR in sys.path:
        sys.path.remove(BACKENDS_DIR)
    sys.path.insert(0, BACKENDS_DIR)
    import config as backends_config  # noqa: F401

    sys.modules["config"] = backends_config


def _load_analyzer():
    """Load Agent6/analyzer.py; restore backends.config afterward."""
    sys.path.insert(0, AGENT6_DIR)
    sys.modules.pop("config", None)
    sys.modules.pop("models", None)
    path = os.path.join(AGENT6_DIR, "analyzer.py")
    spec = importlib.util.spec_from_file_location("agent6_analyzer_under_test", path)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules["agent6_analyzer_under_test"] = mod
    try:
        spec.loader.exec_module(mod)
    finally:
        _restore_backends_config()
    return mod


analyzer = _load_analyzer()


def _extracted(**overrides):
    base = {
        "title": "Boulanger",
        "headings": ["Nos produits"],
        "main_content_text": "Magasin d'électroménager",
        "forms": [],
        "interactive_elements": [
            {"type": "button", "text": "Rechercher", "selector": "button"}
        ],
    }
    base.update(overrides)
    return base


def test_admit_refuses_empty_payload():
    with pytest.raises(ValueError, match="page vide"):
        analyzer._admit_analysis("https://example.com", {})


def test_admit_refuses_missing_url():
    with pytest.raises(ValueError, match="url manquante"):
        analyzer._admit_analysis("", _extracted())


def test_sanitize_site_type_aliases():
    out = analyzer._sanitize_analysis_dict(
        {
            "site_type": "ecommerce",
            "page_summary": "  Shop  ",
            "accessibility_notes": ["ok", "", None],
            "invented": "drop-me",
        }
    )
    assert out["site_type"] == "e-commerce"
    assert out["page_summary"] == "Shop"
    assert out["accessibility_notes"] == ["ok"]
    assert "invented" not in out


def test_sanitize_unknown_site_type_becomes_other():
    out = analyzer._sanitize_analysis_dict(
        {"site_type": "spaceship", "page_summary": "x"}
    )
    assert out["site_type"] == "other"


def test_openrouter_success(monkeypatch):
    fake_chain = MagicMock()
    fake_chain.order_for.return_value = ("gemini", "groq", "openrouter")
    fake_chain.complete_json.return_value = (
        {
            "site_type": "e-commerce",
            "page_summary": "Boutique électro",
            "accessibility_notes": ["Contraste ok"],
        },
        "gemini",
    )
    monkeypatch.setitem(sys.modules, "llm_chain", fake_chain)

    def boom(*_a, **_k):
        raise AssertionError("Mistral should not run")

    monkeypatch.setattr(analyzer, "_call_mistral_analysis", boom)

    result = analyzer.analyze_content("https://boulanger.com", _extracted())
    assert result.site_type == "e-commerce"
    assert "Boutique" in result.page_summary
    assert result.structure.headings == ["Nos produits"]
    fake_chain.complete_json.assert_called_once()


def test_openrouter_fail_falls_back_to_mistral(monkeypatch):
    fake_chain = MagicMock()
    fake_chain.order_for.return_value = ("gemini", "groq", "openrouter")
    fake_chain.complete_json.return_value = (None, "none")
    monkeypatch.setitem(sys.modules, "llm_chain", fake_chain)

    monkeypatch.setattr(
        analyzer,
        "_call_mistral_analysis",
        lambda *_a, **_k: {
            "site_type": "booking",
            "page_summary": "Réservation",
            "accessibility_notes": [],
        },
    )

    result = analyzer.analyze_content(
        "https://example.com/book", _extracted(title="Book")
    )
    assert result.site_type == "booking"
    assert result.page_summary == "Réservation"


def test_both_llm_fail_safe_fallback(monkeypatch):
    fake_chain = MagicMock()
    fake_chain.order_for.return_value = ("gemini", "groq", "openrouter")
    fake_chain.complete_json.return_value = (None, "none")
    monkeypatch.setitem(sys.modules, "llm_chain", fake_chain)
    monkeypatch.setattr(
        analyzer,
        "_call_mistral_analysis",
        lambda *_a, **_k: (_ for _ in ()).throw(RuntimeError("mistral down")),
    )

    result = analyzer.analyze_content(
        "https://example.com",
        _extracted(title="Example Corp", headings=["Welcome"]),
    )
    assert result.site_type == "other"
    assert "Example Corp" in result.page_summary
    assert result.structure.forms == []
