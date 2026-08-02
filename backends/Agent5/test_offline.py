"""
Automated tests for Agent 5 v2 changes.

These run entirely offline (stub mode, or pure helper functions) so they
work in CI or a laptop with no API key configured. They complement, and
don't replace, test_agent5.py (which is a manual worked-examples runner,
meant to be read and eyeballed against real LLM output).

Run with:
    pytest test_offline.py -v
"""

import pytest

from agent5 import Agent5, _looks_uncertain, MAX_CONSECUTIVE_CLARIFICATIONS
from schemas import Agent5Output


@pytest.fixture(autouse=True)
def _no_live_search(monkeypatch):
    """test_offline.py must stay deterministic and network-free regardless
    of whatever SEARCH_API_PROVIDER/SEARCH_API_KEY happen to be set in the
    developer's real .env (e.g. for manually testing server.py/cli.py) --
    these tests exercise the stub/harness logic, not the live search API.
    Patched in both modules since capability_registry's own functions
    (e.g. resolve_site_alias) reference the name locally, independent of
    agent5's imported copy."""
    monkeypatch.setattr("capability_registry.search_api_configured", lambda: False)
    monkeypatch.setattr("agent5.search_api_configured", lambda: False)


# ---------------------------------------------------------------------
# schemas.py -- contract is unchanged from v1, these just document/lock it
# ---------------------------------------------------------------------


def test_schema_accepts_a_minimal_feasible_result():
    out = Agent5Output.from_dict({
        "status": "feasible",
        "intent_type": "direct_navigation",
        "confidence": 0.9,
    })
    assert out.status == "feasible"
    assert out.target_site is None
    assert out.parameters == {}
    assert out.proposed_options == []


def test_schema_rejects_invalid_status():
    with pytest.raises(ValueError):
        Agent5Output.from_dict({
            "status": "not_a_real_status",
            "intent_type": "unclear",
            "confidence": 0.1,
        })


def test_schema_requires_message_for_user_when_needs_clarification():
    with pytest.raises(ValueError):
        Agent5Output.from_dict({
            "status": "needs_clarification",
            "intent_type": "vague_task",
            "confidence": 0.5,
            "message_for_user": None,
        })


# ---------------------------------------------------------------------
# _looks_uncertain -- new in v2
# ---------------------------------------------------------------------


@pytest.mark.parametrize("text", [
    "I don't know",
    "not sure honestly",
    "maybe, whatever works for you",
    "either one is fine",
    "no preference really",
])
def test_uncertainty_detected(text):
    assert _looks_uncertain(text) is True


@pytest.mark.parametrize("text", [
    "book a train ticket from Paris to Lyon tomorrow",
    "take me to sncf-connect.com",
    "I want a 40L hiking backpack under 100 euros",
])
def test_uncertainty_not_detected(text):
    assert _looks_uncertain(text) is False


# ---------------------------------------------------------------------
# Offline stub -- existing behavior preserved
# ---------------------------------------------------------------------


def _arm_a_confirmation(agent, site="booking.com"):
    """
    Put the agent into a pending-confirmation state, deliberately.

    The stub classifies anything naming a site as `direct_navigation` +
    `search_general`, which is now LOW risk and therefore acted on immediately.
    So a confirmation cannot be provoked through the stub by wording alone — the
    engaging classification is constructed here instead, which is also the
    honest way to test the gate rather than the stub's keyword table.
    """
    return agent._ensure_site_and_confirmation(
        {
            "status": "feasible",
            "intent_type": "specific_task",
            "target_site": site,
            "task_description": "book_hotel",
            "parameters": {},
            "confidence": 0.9,
            "message_for_user": None,
            "proposed_options": [],
        },
        "book a hotel",
    )


def test_stub_direct_navigation_via_alias_is_acted_on_immediately():
    # Behaviour change: the confirmation gate is now tiered by risk
    # (Agent5/task_risk.py). "Take me to X" is direct navigation — asking the
    # user to confirm the page they just named is the friction the tiering
    # exists to remove. It used to come back needs_clarification, and the mobile
    # client then discarded the question because it only renders an action for
    # status == "feasible".
    agent = Agent5(use_llm=False)
    result = agent.handle("take me to the amazon website")
    assert result["status"] == "feasible"
    assert result["target_site"] == "amazon.com"
    assert result["task_description"] == "search_general"
    assert agent.pending_confirmation is None


def test_an_engaging_task_still_waits_for_a_yes():
    """The other half of the tiering: booking something still asks first."""
    agent = Agent5(use_llm=False)
    proposed = _arm_a_confirmation(agent)
    assert proposed["status"] == "needs_clarification"
    assert proposed["message_for_user"]

    confirmed = agent.handle("yes")
    assert confirmed["status"] == "feasible"
    assert confirmed["target_site"] == "booking.com"
    assert confirmed["message_for_user"] is None


def test_confirmation_rejection_clears_pending_state():
    agent = Agent5(use_llm=False)
    _arm_a_confirmation(agent)
    result = agent.handle("no, something else")
    assert agent.pending_confirmation is None
    assert result["status"] == "needs_clarification"


def test_ambiguous_reply_after_proposal_is_treated_as_a_new_message():
    agent = Agent5(use_llm=False)
    _arm_a_confirmation(agent)
    # Not a yes/no -- a fresh, unrelated request. Should not be force-fit
    # into a confirmation and should clear the pending state.
    agent.handle("actually, what's the weather like")
    assert agent.pending_confirmation is None


def test_stub_vague_task_needs_clarification():
    agent = Agent5(use_llm=False)
    result = agent.handle("I want to buy a backpack")
    assert result["status"] == "needs_clarification"
    assert result["intent_type"] == "vague_task"
    assert result["message_for_user"]
    assert len(result["proposed_options"]) > 0


def test_stub_specific_task_is_feasible():
    agent = Agent5(use_llm=False)
    result = agent.handle("book a hotel tomorrow")
    assert result["status"] == "feasible"
    assert result["intent_type"] == "specific_task"


# ---------------------------------------------------------------------
# New v2 behavior: stop asking after MAX_CONSECUTIVE_CLARIFICATIONS
# ---------------------------------------------------------------------


def test_stub_stops_asking_after_repeated_vague_answers():
    agent = Agent5(use_llm=False)

    # First vague request -> needs_clarification (as before).
    first = agent.handle("I want to buy something")
    assert first["status"] == "needs_clarification"

    # Repeat vague answers past the threshold: the stub should stop
    # re-asking and fall back to a reasonable default instead.
    last_result = first
    for _ in range(MAX_CONSECUTIVE_CLARIFICATIONS):
        last_result = agent.handle("I want to order something")

    assert last_result["status"] == "feasible"
    assert last_result["message_for_user"]  # explains the assumption made


def test_stub_defaults_immediately_when_user_sounds_uncertain():
    agent = Agent5(use_llm=False)
    agent.handle("I want to buy something")  # -> needs_clarification, offers options

    # User responds with hesitation rather than a real answer.
    result = agent.handle("I don't know, whatever works")
    assert result["status"] == "feasible"
    assert "assumed_choice" in result["parameters"] or result["parameters"].get("raw_text")


# ---------------------------------------------------------------------
# New v2 behavior: reset() clears conversation state
# ---------------------------------------------------------------------


def test_reset_clears_history():
    agent = Agent5(use_llm=False)
    agent.handle("I want to buy a backpack")
    assert len(agent.history) == 1
    agent.reset()
    assert agent.history == []


def test_consecutive_clarifications_resets_after_a_feasible_turn():
    agent = Agent5(use_llm=False)
    agent.handle("I want to buy a backpack")  # needs_clarification
    assert agent._consecutive_clarifications() == 1
    agent.handle("take me to amazon")  # needs_clarification (proposal, awaiting confirmation)
    agent.handle("yes")  # feasible, now confirmed
    assert agent._consecutive_clarifications() == 0


# ---------------------------------------------------------------------
# New v2 behavior: handle() never raises even when validation fails
# ---------------------------------------------------------------------


def test_handle_degrades_gracefully_on_schema_violation(monkeypatch):
    agent = Agent5(use_llm=False)

    def broken_stub(user_text):
        return {"status": "not_a_valid_status", "intent_type": "unclear", "confidence": 0.1}

    monkeypatch.setattr(agent, "_handle_with_stub", broken_stub)

    # Must NOT raise -- should degrade to a valid needs_clarification result.
    result = agent.handle("anything")
    assert result["status"] == "needs_clarification"
    assert result["message_for_user"]
