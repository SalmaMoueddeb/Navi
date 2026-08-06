"""
The planner had one fewer rung than the page adapter, on the same free tier.

WHAT WAS WRONG. `page_adapter.adapt_page()` has run gemini → groq → mistral for a
while. `browser_planner.plan_next_action()` ran gemini → mistral:

    $ grep -c groq backends/browser_planner.py
    0

Same process, same Groq key, same free quota — and the planner is the MOST
frequent model call in the system. It skipped the middle rung and landed on the
paid Mistral workspace, whose rate limit is the one that actually hurts. The
user's log is a page of `plan_provider {'provider': 'mistral'}`.

These tests pin the order and, more importantly, pin the boundaries: what Groq
is allowed to lose (the screenshot) and what it must not change (a refusal is
still a refusal).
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

import browser_planner  # noqa: E402
import config  # noqa: E402
import gemini_client  # noqa: E402
import groq_client  # noqa: E402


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


PLAN = {"type": "type", "ref": "7", "text": "pc gamer", "why": "champ de recherche"}


class Providers:
    """
    Every provider present and recording. `fail("gemini")` makes one break.

    Recording happens BEFORE the failure so a tier that was tried and refused is
    still visible in the log — otherwise "gemini was skipped" and "gemini was
    called and 429'd" would be indistinguishable, which is exactly the question
    these tests exist to answer.
    """

    def __init__(self):
        self.calls: list[str] = []
        self.broken: set[str] = set()

    def fail(self, name: str) -> None:
        self.broken.add(name)

    def _run(self, name: str, result):
        self.calls.append(name)
        if name in self.broken:
            raise RuntimeError(f"{name}: 429 rate limit")
        return result


@pytest.fixture
def providers(monkeypatch):
    p = Providers()

    monkeypatch.setattr(config, "MISTRAL_API_KEY", "mistral-key", raising=False)
    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: True)
    monkeypatch.setattr(gemini_client, "gemini_configured_for", lambda _agent: True)
    monkeypatch.setattr(gemini_client, "gemini_cooling_down", lambda: False)
    monkeypatch.setattr(groq_client, "groq_configured_for", lambda _agent: True)

    import ollama_client
    import nvidia_client
    import openrouter_client

    monkeypatch.setattr(ollama_client, "ollama_configured_for", lambda _agent: False)
    monkeypatch.setattr(nvidia_client, "nvidia_configured_for", lambda _agent: False)
    # Default fixture: OpenRouter off so existing gemini→groq assertions stay valid.
    monkeypatch.setattr(
        openrouter_client, "openrouter_configured_for", lambda _agent: False
    )

    import json

    monkeypatch.setattr(
        gemini_client, "complete_json", lambda *a, **k: p._run("gemini", dict(PLAN))
    )
    monkeypatch.setattr(
        groq_client, "complete_json", lambda *a, **k: p._run("groq", dict(PLAN))
    )
    monkeypatch.setattr(
        browser_planner,
        "_call_mistral_planner",
        lambda *a, **k: p._run("mistral", json.dumps(PLAN)),
    )
    return p


# --- the order --------------------------------------------------------------


def test_gemini_first_and_nothing_else_is_touched(providers):
    action = browser_planner.plan_next_action(task(), page())
    assert providers.calls == ["gemini"]
    assert action["provider"] == "gemini"


def test_OPENROUTER_LEADS_THE_AUTONOMOUS_CASCADE(providers, monkeypatch):
    """
    The planner is the most frequent model call in the system — one per step,
    six to fourteen per task — so the tier with headroom goes FIRST rather than
    after Gemini. Gemini stays second because it is the only mid-cascade tier
    that can read a screenshot.
    """
    import openrouter_client

    monkeypatch.setattr(
        openrouter_client, "openrouter_configured_for", lambda _agent: True
    )
    monkeypatch.setattr(
        openrouter_client,
        "complete_json",
        lambda *a, **k: providers._run("openrouter", dict(PLAN)),
    )

    action = browser_planner.plan_next_action(task(), page())

    assert providers.calls == ["openrouter"], "nothing below it is touched"
    assert action["provider"] == "openrouter"


def test_gemini_is_second_so_vision_still_has_somewhere_to_go(providers, monkeypatch):
    import openrouter_client

    monkeypatch.setattr(
        openrouter_client, "openrouter_configured_for", lambda _agent: True
    )
    monkeypatch.setattr(
        openrouter_client,
        "complete_json",
        lambda *a, **k: providers._run("openrouter", dict(PLAN)),
    )
    providers.fail("openrouter")

    action = browser_planner.plan_next_action(task(), page())

    assert providers.calls == ["openrouter", "gemini"]
    assert action["provider"] == "gemini"

def test_THE_GAP_gemini_down_reaches_groq_before_mistral(providers, monkeypatch):
    """The whole point: the free rung is used before the paid workspace."""
    providers.fail("gemini")

    action = browser_planner.plan_next_action(task(), page())

    assert providers.calls == ["gemini", "groq"], "mistral must not be reached yet"
    assert action["provider"] == "groq"


def test_mistral_is_still_the_last_resort(providers, monkeypatch):
    providers.fail("gemini")
    providers.fail("groq")

    action = browser_planner.plan_next_action(task(), page())

    assert providers.calls == ["gemini", "groq", "mistral"]
    assert action["provider"] == "mistral"


def test_groq_is_skipped_when_it_has_no_key(providers, monkeypatch):
    providers.fail("gemini")
    monkeypatch.setattr(groq_client, "groq_configured_for", lambda _agent: False)

    browser_planner.plan_next_action(task(), page())

    assert providers.calls == ["gemini", "mistral"], "an unconfigured tier costs no call"


def test_a_groq_only_deployment_can_plan(providers, monkeypatch):
    """
    `planner_unconfigured` used to mean "no Gemini AND no Mistral". With a third
    provider that reading refuses a deployment that works.
    """
    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: False)
    monkeypatch.setattr(gemini_client, "gemini_configured_for", lambda _a: False)
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "", raising=False)
    monkeypatch.setattr(config, "get_agent_key", lambda *_a, **_k: None)

    action = browser_planner.plan_next_action(task(), page())

    assert action.get("reason") != "planner_unconfigured"
    assert providers.calls == ["groq"]


def test_no_provider_at_all_is_still_unconfigured_and_not_retryable(monkeypatch):
    # Retrying cannot make a key appear between two calls.
    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: False)
    monkeypatch.setattr(gemini_client, "gemini_configured_for", lambda _a: False)
    monkeypatch.setattr(groq_client, "groq_configured_for", lambda _agent: False)
    import ollama_client
    import nvidia_client

    monkeypatch.setattr(ollama_client, "ollama_configured_for", lambda _a: False)
    monkeypatch.setattr(nvidia_client, "nvidia_configured_for", lambda _a: False)
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "", raising=False)
    monkeypatch.setattr(config, "get_agent_key", lambda *_a, **_k: None)

    action = browser_planner.plan_next_action(task(), page())

    assert action["type"] == "error"
    assert action["reason"] == "planner_unconfigured"
    assert action["retryable"] is False
    assert "GROQ" in action["why"], "the message must name what is missing"


def test_force_screenshot_skips_text_only_tiers(providers, monkeypatch):
    """Blind-plan recovery: do not re-hit Groq; go Gemini then Mistral."""
    providers.fail("gemini")

    action = browser_planner.plan_next_action(
        task(), page(), force_screenshot=True, screenshot="data:image/jpeg;base64,AAAA"
    )

    assert providers.calls == ["gemini", "mistral"]
    assert action["provider"] == "mistral"
    assert action.get("force_vision_retry") is True


def test_OLLAMA_IS_THE_LAST_RESORT_AND_STILL_EXISTS(providers, monkeypatch):
    """
    It sits behind Mistral now, not in front of it — but it is still there.

    The run that prompted this order had every tier above rate-limited, and all
    five of its steps were planned by Ollama. A chain that stopped at Mistral
    would have ended that session instead of finishing it.
    """
    for name in ("gemini", "groq", "mistral"):
        providers.fail(name)
    import ollama_client

    monkeypatch.setattr(ollama_client, "ollama_configured_for", lambda _a: True)
    monkeypatch.setattr(
        ollama_client, "complete_json", lambda *a, **k: providers._run("ollama", dict(PLAN))
    )

    action = browser_planner.plan_next_action(task(), page())

    assert providers.calls[-1] == "ollama"
    assert providers.calls.index("mistral") < providers.calls.index("ollama")
    assert action["provider"] == "ollama"

# --- what Groq is allowed to lose, and what it is not -----------------------


def test_groq_gets_no_screenshot_and_that_is_not_a_break(providers, monkeypatch):
    """
    Groq has no vision here. A run that was using a screenshot loses it at this
    tier — a degradation, not a failure: actions are built from the refs in the
    prompt, and the screenshot only ever disambiguated them.
    """
    providers.fail("gemini")
    seen: dict = {}

    def groq(system, user, **kwargs):
        seen["kwargs"] = kwargs
        seen["user"] = user
        return dict(PLAN)

    monkeypatch.setattr(groq_client, "complete_json", groq)

    action = browser_planner.plan_next_action(
        task(), page(), screenshot="data:image/jpeg;base64,AAAA"
    )

    assert "images_b64" not in seen["kwargs"], "groq_client takes no images"
    assert action["type"] == "type", "the plan is still usable without the image"


def test_mistral_still_receives_the_screenshot(providers, monkeypatch):
    """Adding a text-only tier must not cost the tier below its vision."""
    providers.fail("gemini")
    providers.fail("groq")
    seen: dict = {}

    def mistral(prompt, screenshot):
        seen["screenshot"] = screenshot
        import json

        return json.dumps(PLAN)

    monkeypatch.setattr(browser_planner, "_call_mistral_planner", mistral)

    browser_planner.plan_next_action(
        task(), page(), screenshot="data:image/jpeg;base64,AAAA"
    )

    assert seen["screenshot"] == "data:image/jpeg;base64,AAAA"


def test_an_unreadable_groq_reply_falls_through_instead_of_planning_junk(
    providers, monkeypatch
):
    providers.fail("gemini")

    def groq(*_a, **_k):
        raise RuntimeError("groq response not JSON")

    monkeypatch.setattr(groq_client, "complete_json", groq)

    action = browser_planner.plan_next_action(task(), page())

    assert action["provider"] == "mistral"


def test_a_refusal_is_not_something_a_second_provider_can_overturn(monkeypatch):
    """
    `PlanRefused` is a decision about the TASK, not a provider outage. Retrying
    it down the chain would turn a deliberate "no" into three attempts at doing
    the thing anyway.
    """
    monkeypatch.setattr(gemini_client, "gemini_configured", lambda: True)
    monkeypatch.setattr(groq_client, "groq_configured_for", lambda _agent: True)

    bad = dict(task())
    bad["status"] = "needs_clarification"

    with pytest.raises(browser_planner.PlanRefused):
        browser_planner.plan_next_action(bad, page())

