"""
The circuit breaker blames the provider that actually failed.

WHAT WAS WRONG. `llm_chain.complete_json` appended bare exceptions to `errors`
at every tier — nothing said which provider raised them. When a whole cascade
failed, `llm_gateway.complete()` could only blame `chosen[-1]`, the last
provider in that agent's STATIC order — regardless of which one(s) actually
broke. A provider first or mid-cascade could fail every single call and its
breaker would never open; a provider last in line accumulated failures that
were never its own and got cooled down for no reason.

THE FIX, IN TWO HALVES. `llm_chain` now tags each exception with
`exc.navi_provider` at the point it is caught (every `except` block in the
cascade). `llm_gateway.complete()` reads that tag off every exception in
`tier_errors` and records a failure against each NAMED provider, not just the
last configured one.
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
import llm_gateway  # noqa: E402
import config  # noqa: E402
import gemini_client  # noqa: E402
import groq_client  # noqa: E402
import openrouter_client  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_breaker_state():
    """
    `_FAILURES` / `_COOLDOWN_UNTIL` are module-level dicts shared by every
    caller of the gateway — including every OTHER test file in this suite that
    exercises a real provider failure through `plan_next_action`. Leaving a
    provider mid-cooldown after this file's tests would fail unrelated tests
    depending on run order; leaving one FROM an earlier file would fail these.
    Snapshot and restore on both sides.
    """
    saved_failures = dict(llm_gateway._FAILURES)
    saved_cooldowns = dict(llm_gateway._COOLDOWN_UNTIL)
    llm_gateway._FAILURES.clear()
    llm_gateway._COOLDOWN_UNTIL.clear()
    yield
    llm_gateway._FAILURES.clear()
    llm_gateway._FAILURES.update(saved_failures)
    llm_gateway._COOLDOWN_UNTIL.clear()
    llm_gateway._COOLDOWN_UNTIL.update(saved_cooldowns)


# --- llm_chain tags every exception with the provider that raised it --------


def test_openrouter_unified_exception_is_tagged(monkeypatch):
    monkeypatch.setattr(openrouter_client, "openrouter_configured_for", lambda _a: True)

    def boom(*_a, **_k):
        raise RuntimeError("openrouter down")

    monkeypatch.setattr(openrouter_client, "complete_json", boom)

    errors: list = []
    parsed, provider = llm_chain.complete_json(
        "sys", "user", agent="agent8", tag="[t]", order=("openrouter",), errors=errors
    )
    assert parsed is None and provider == "none"
    assert len(errors) == 1
    assert errors[0].navi_provider == "openrouter"


def test_openrouter_flash_exception_is_tagged(monkeypatch):
    monkeypatch.setattr(openrouter_client, "openrouter_configured_for", lambda _a: True)

    def boom(*_a, **_k):
        raise RuntimeError("openrouter flash down")

    monkeypatch.setattr(openrouter_client, "complete_json", boom)

    errors: list = []
    llm_chain.complete_json(
        "sys", "user", agent="agent8", tag="[t]", order=("openrouter_flash",), errors=errors
    )
    assert errors[0].navi_provider == "openrouter_flash"


def test_groq_exception_is_tagged(monkeypatch):
    monkeypatch.setattr(groq_client, "groq_cooling_down", lambda: False)
    monkeypatch.setattr(groq_client, "groq_configured_for", lambda _a: True)

    def boom(*_a, **_k):
        raise RuntimeError("groq down")

    monkeypatch.setattr(groq_client, "complete_json", boom)

    errors: list = []
    llm_chain.complete_json(
        "sys", "user", agent="agent6", tag="[t]", order=("groq",), errors=errors
    )
    assert errors[0].navi_provider == "groq"


def test_gemini_exception_is_tagged(monkeypatch):
    monkeypatch.setattr(gemini_client, "gemini_cooling_down", lambda: False)
    monkeypatch.setattr(gemini_client, "gemini_configured_for", lambda _a: True)

    def boom(*_a, **_k):
        raise RuntimeError("gemini down")

    monkeypatch.setattr(gemini_client, "complete_json", boom)

    errors: list = []
    llm_chain.complete_json(
        "sys", "user", agent="agent8", tag="[t]", order=("gemini",), errors=errors
    )
    assert errors[0].navi_provider == "gemini"


def test_mistral_exception_is_tagged(monkeypatch):
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "k", raising=False)

    def boom(system, user):
        raise RuntimeError("mistral down")

    errors: list = []
    llm_chain.complete_json(
        "sys",
        "user",
        agent="agent8",
        tag="[t]",
        order=("mistral",),
        mistral=boom,
        errors=errors,
    )
    assert errors[0].navi_provider == "mistral"


# --- the gateway blames every provider that actually failed -----------------


def test_the_gateway_blames_every_failed_provider_not_just_the_last(monkeypatch):
    """
    THE BUG. Two providers configured, `chosen = ("gemini", "mistral")`, both
    broken. Before the fix, only `mistral` (the last one) ever accumulated a
    failure — `gemini`'s breaker never opened no matter how many times it was
    the one that actually errored out.
    """
    tagged_errors: list = []

    def fake_complete_json(*_a, order=(), errors=None, **_k):
        for name in order:
            exc = RuntimeError(f"{name} down")
            exc.navi_provider = name
            if errors is not None:
                errors.append(exc)
            tagged_errors.append(exc)
        return None, "none"

    monkeypatch.setattr(llm_chain, "complete_json", fake_complete_json)

    for _ in range(llm_gateway.FAILURE_THRESHOLD):
        llm_gateway.complete(
            "agent8", "sys", "user", order=("gemini", "mistral")
        )

    assert llm_gateway._FAILURES.get("gemini", 0) >= llm_gateway.FAILURE_THRESHOLD
    assert llm_gateway._FAILURES.get("mistral", 0) >= llm_gateway.FAILURE_THRESHOLD
    assert llm_gateway._provider_available("gemini") is False
    assert llm_gateway._provider_available("mistral") is False


def test_a_provider_that_never_actually_failed_is_never_blamed(monkeypatch):
    """Only the providers present in `tier_errors` accumulate a failure."""

    def fake_complete_json(*_a, order=(), errors=None, **_k):
        exc = RuntimeError("mistral down")
        exc.navi_provider = "mistral"
        if errors is not None:
            errors.append(exc)
        return None, "none"

    monkeypatch.setattr(llm_chain, "complete_json", fake_complete_json)

    llm_gateway.complete("agent8", "sys", "user", order=("gemini", "mistral"))

    assert llm_gateway._FAILURES.get("gemini", 0) == 0
    assert llm_gateway._FAILURES.get("mistral", 0) == 1


def test_an_untagged_exception_falls_back_to_the_old_behaviour(monkeypatch):
    """Defensive path: nothing in this codebase should raise one, but a bare
    exception must not crash the gateway — it blames the last configured
    provider, same as before this fix."""

    def fake_complete_json(*_a, order=(), errors=None, **_k):
        if errors is not None:
            errors.append(RuntimeError("unattributed failure"))
        return None, "none"

    monkeypatch.setattr(llm_chain, "complete_json", fake_complete_json)

    llm_gateway.complete("agent8", "sys", "user", order=("gemini", "mistral"))

    assert llm_gateway._FAILURES.get("mistral", 0) == 1
    assert llm_gateway._FAILURES.get("gemini", 0) == 0


def test_the_error_shown_to_the_user_is_still_the_last_tier_tried():
    """
    `_plan_error_from_exc` reads `tier_errors[-1]` unchanged — attribution for
    the breaker is orthogonal to which message reaches the user. A rate-limit
    on the LAST tier produces the retryable rate-limit message even though an
    earlier tier failed for an unrelated reason.
    """
    import browser_planner

    tier_errors = [RuntimeError("mistral: 500 internal"), RuntimeError("gemini: 429")]
    result = browser_planner._plan_error_from_exc(tier_errors[-1], {})
    assert result["reason"] == "planner_rate_limited"
    assert "429" in result["why"]
