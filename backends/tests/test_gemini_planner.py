"""
Gemini-first Agent 8 planner with Mistral fallback.
"""

from __future__ import annotations

import browser_planner
import crawl_hints


def _task(**overrides):
    base = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "example.com",
        "task_description": "search_general",
        "confidence": 0.9,
        "parameters": {"query": "aspirateur"},
    }
    base.update(overrides)
    return base


def _page(elements=None):
    return {
        "url": "https://example.com/",
        "title": "Shop",
        "elements": elements
        or [
            {
                "ref": "1",
                "tag": "input",
                "type": "search",
                "label": "Recherche",
                "role": "searchbox",
            }
        ],
    }


# EVERY TIER OFF, NOT JUST TWO.
#
# These tests were written when the planner was Gemini → Mistral, so disabling
# those two meant "no provider". The chain is now Gemini → Groq → Ollama →
# NVIDIA → Mistral, and with real keys in the ambient .env the tests below stopped
# testing the planner and started making live API calls — burning quota on every
# run and passing or failing depending on somebody else's rate limit.
def _no_providers(monkeypatch):
    """Neutralise every tier so the planner is exercised offline and for free."""
    import config
    import gemini_client

    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: False)
    monkeypatch.setattr(gemini_client, "gemini_configured_for", lambda _a: False)
    monkeypatch.setattr(gemini_client, "gemini_cooling_down", lambda: True)
    for name in ("openrouter", "groq", "ollama", "nvidia"):
        try:
            module = __import__(f"{name}_client")
        except ImportError:
            continue
        monkeypatch.setattr(module, f"{name}_configured_for", lambda _a: False, raising=False)
    monkeypatch.setattr(config, "MISTRAL_API_KEY", None, raising=False)


def _disable_openrouter(monkeypatch):
    try:
        import openrouter_client

        monkeypatch.setattr(
            openrouter_client, "openrouter_configured_for", lambda _a: False
        )
    except ImportError:
        pass


def test_gemini_path_returns_sanitized_action(monkeypatch):
    _disable_openrouter(monkeypatch)
    monkeypatch.setattr(
        "gemini_client.gemini_configured", lambda: True, raising=False
    )
    import gemini_client

    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: True)

    def fake_complete(system, user, images_b64=None, **kwargs):
        return {
            "type": "type",
            "ref": "1",
            "text": "aspirateur",
            "why": "Rechercher",
            "confidence": 0.9,
        }

    monkeypatch.setattr(gemini_client, "complete_json", fake_complete)
    monkeypatch.setattr(browser_planner.config, "MISTRAL_API_KEY", None)

    action = browser_planner.plan_next_action(task=_task(), page=_page())
    assert action["type"] == "type"
    assert action["ref"] == "1"
    assert action.get("provider") == "gemini"


def test_gemini_failure_falls_back_to_mistral(monkeypatch):
    _disable_openrouter(monkeypatch)
    import gemini_client

    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: True)

    def boom(*args, **kwargs):
        raise RuntimeError("gemini down")

    monkeypatch.setattr(gemini_client, "complete_json", boom)
    monkeypatch.setattr(browser_planner.config, "MISTRAL_API_KEY", "test-key")
    monkeypatch.setattr(
        browser_planner.config, "get_agent_key", lambda slot: "test-key"
    )

    def fake_mistral(prompt, screenshot):
        return '{"type":"click","ref":"1","why":"ok","confidence":0.8}'

    monkeypatch.setattr(browser_planner, "_call_mistral_planner", fake_mistral)

    # Need an element that click can resolve — add a button
    page = _page(
        [
            {
                "ref": "1",
                "tag": "button",
                "label": "Rechercher",
                "type": "submit",
            }
        ]
    )
    action = browser_planner.plan_next_action(task=_task(), page=page)
    assert action["type"] == "click"
    assert action.get("provider") == "mistral"


def test_unconfigured_returns_error(monkeypatch):
    _no_providers(monkeypatch)
    monkeypatch.setattr(
        browser_planner.config, "get_agent_key", lambda slot: None
    )

    action = browser_planner.plan_next_action(task=_task(), page=_page())
    assert action["type"] == "error"
    assert action["reason"] == "planner_unconfigured"


def test_crawl_hints_cached_per_host(monkeypatch):
    crawl_hints.clear_cache_for_tests()
    monkeypatch.setattr(crawl_hints.config, "FIRECRAWL_API_KEY", None)

    import gemini_client

    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: False)

    h1 = crawl_hints.get_crawl_hints(
        "https://sparse.example/",
        element_count=0,
        force_new_site=True,
    )
    assert h1 is not None
    assert h1["host"] == "sparse.example"

    # Second call uses cache — should_fetch false, returns cache
    h2 = crawl_hints.get_crawl_hints(
        "https://sparse.example/other",
        element_count=0,
        force_new_site=False,
    )
    assert h2 == h1
