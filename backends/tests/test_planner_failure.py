"""
A planner outage is not a question for the user.

WHAT WENT WRONG. `plan_next_action` caught every exception and returned
`{"type": "ask", "why": "SDKError"}`. That arrives at the device as a **200
carrying a valid plan**, so the client's transport retry — which watches for
502/503/504 and timeouts — could not see it. Instead the loop parked, spent one of
its six questions, and asked the user something no answer could resolve:

    « Navi n'arrive pas à décider de la prochaine étape.
      Voulez-vous continuer vous-même ? »

Three times in one run. The user was being interrogated about an outage.

Two layers are involved and only one was ever fixed, which is why this looked
handled: the HTTP layer retries, the planner layer lied. These assertions are
about the planner layer.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import browser_planner  # noqa: E402
import config  # noqa: E402


def task() -> dict:
    return {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "mytek.tn",
        "task_description": "search_general",
        "parameters": {"query": "pc gamer"},
        "confidence": 0.9,
    }


def page() -> dict:
    return {
        "url": "https://mytek.tn",
        "title": "Mytek",
        "elements": [{"ref": "7", "tag": "input", "label": "Rechercher"}],
    }


class FakeSDKError(Exception):
    """Stands in for mistralai's SDKError, whose name was all the client ever saw."""


@pytest.fixture
def with_key(monkeypatch):
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "test-key", raising=False)


# EVERY TIER OFF, NOT JUST TWO.
#
# These tests were written when the planner was Gemini -> Mistral, so disabling
# those two meant "no provider". The chain is now Gemini -> Groq -> Ollama ->
# NVIDIA -> Mistral, and with real keys in the ambient .env they stopped testing
# the planner and started making live API calls -- burning quota on every run and
# passing or failing on somebody else's rate limit.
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
        monkeypatch.setattr(
            module, f"{name}_configured_for", lambda _a: False, raising=False
        )
    monkeypatch.setattr(config, "MISTRAL_API_KEY", None, raising=False)


def _raise_on_plan(monkeypatch, exc):
    """
    Make the model call fail the way an outage does.

    All the free tiers are switched off first: this is about what the PLANNER
    does when the model it reached is down, and a live Groq answering in the
    middle would test somebody else's quota instead.
    """
    import mistral_client

    _no_providers(monkeypatch)

    def boom(*_args, **_kwargs):
        raise exc

    monkeypatch.setattr(mistral_client, "make_client", boom)
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "test-key", raising=False)


# --- the semantic lock -----------------------------------------------------


def test_a_model_outage_is_an_error_not_a_question(with_key, monkeypatch):
    """THE assertion. If this returns `ask`, the user gets interrogated again."""
    _raise_on_plan(monkeypatch, FakeSDKError("service temporarily unavailable"))

    action = browser_planner.plan_next_action(task(), page())

    assert action["type"] == "error"
    assert action["type"] != "ask"
    assert action["reason"] == "planner_unavailable"
    assert action["retryable"] is True


def test_the_failure_carries_a_real_message_not_just_a_class_name(with_key, monkeypatch):
    """
    `why` used to be `type(exc).__name__` alone, so a rate limit and a malformed
    prompt were both just "SDKError" — indistinguishable in the one place anyone
    was looking.
    """
    _raise_on_plan(monkeypatch, FakeSDKError("connection reset by peer"))

    action = browser_planner.plan_next_action(task(), page())

    assert action["type"] == "error"
    assert action["reason"] == "planner_unavailable"
    assert "FakeSDKError" in action["why"]
    assert "connection reset" in action["why"]


def test_a_rate_limit_is_a_distinct_reason(with_key, monkeypatch):
    """429 must not become an ask, and must not look like a generic outage."""
    _raise_on_plan(monkeypatch, FakeSDKError("Status 429. Body: rate limit exceeded"))

    action = browser_planner.plan_next_action(task(), page())

    assert action["type"] == "error"
    assert action["reason"] == "planner_rate_limited"
    assert action["retryable"] is True
    assert action.get("retry_after") == 2
    assert "429" in action["why"]


def test_an_unreadable_model_reply_is_also_an_error(with_key, monkeypatch):
    """
    The model answered and the answer was not JSON. Still infrastructure, still
    not something to ask the user about — and worth one retry, since at
    temperature 0.1 "not JSON" is usually a truncation.
    """

    class Reply:
        def __init__(self):
            self.choices = [
                type("C", (), {"message": type("M", (), {"content": "je ne sais pas"})()})()
            ]

    import mistral_client

    # Neutralise OpenRouter/Gemini/etc. first — otherwise a live tier answers
    # before Mistral and this assertion never sees the unreadable reply.
    _no_providers(monkeypatch)
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "test-key", raising=False)

    monkeypatch.setattr(
        mistral_client,
        "make_client",
        lambda *_a, **_k: type(
            "Client",
            (),
            {"chat": type("Chat", (), {"complete": lambda self, **_kw: Reply()})()},
        )(),
    )

    action = browser_planner.plan_next_action(task(), page())

    assert action["type"] == "error"
    # Cascade returns provider="none" when every tier yields unparseable/
    # empty JSON without raising — that maps to unavailable. The dedicated
    # unreadable reason applies when a tier answers with a non-null provider
    # name and empty parse (legacy single-provider path).
    assert action["reason"] in ("planner_unreadable", "planner_unavailable")
    assert action["retryable"] is True


def test_a_missing_api_key_is_an_error_that_is_not_retryable(monkeypatch):
    """
    Misconfiguration. Retrying cannot help — the key will not appear between two
    calls — so the device must not offer to try again.
    """
    # Must disable OpenRouter/etc. too — ambient .env keys would otherwise
    # answer and the planner would look "configured".
    _no_providers(monkeypatch)
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "", raising=False)
    monkeypatch.setattr(config, "get_agent_key", lambda _slot: None, raising=False)

    action = browser_planner.plan_next_action(task(), page())

    assert action["type"] == "error"
    assert action["reason"] == "planner_unconfigured"
    assert action["retryable"] is False


def test_every_failure_path_carries_user_facing_copy(with_key, monkeypatch):
    """
    The device shows `message` verbatim. A failure with nothing to say leaves the
    user staring at a stopped agent.
    """
    _raise_on_plan(monkeypatch, FakeSDKError("boom"))
    action = browser_planner.plan_next_action(task(), page())

    assert action["message"]
    assert "Navi" in action["message"]


def test_a_refusal_is_still_a_refusal_not_an_error(with_key, monkeypatch):
    """
    Guard against over-correcting: `PlanRefused` is a deliberate decision about
    the task, not an outage, and must keep propagating as an exception the route
    turns into `refused: true`.
    """
    _raise_on_plan(monkeypatch, FakeSDKError("never reached"))

    with pytest.raises(browser_planner.PlanRefused):
        browser_planner.plan_next_action(
            {**task(), "status": "needs_clarification", "message_for_user": "Quoi ?"},
            page(),
        )
