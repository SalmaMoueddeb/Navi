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

from agent5 import (
    Agent5,
    _derive_sub_goals,
    _ensure_goal_fields,
    _looks_uncertain,
    MAX_CONSECUTIVE_CLARIFICATIONS,
)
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


# ---------------------------------------------------------------------
# Multi-step requests (user_goal / success_criteria / sub_goals)
#
# THE RUN THESE ARE WRITTEN AGAINST (session ik21xh). « Ouvre Wikipedia et
# cherche "Rome wars", puis ouvre le premier lien » was classified
# `search_general` with `query = "Rome wars"`. The third step was dropped here,
# before the browser agent ever started, so the planner's whole instruction was
# "search for Rome wars" — and on the results page the only thing left to do was
# search again. It did, until it ran out of steps.
# ---------------------------------------------------------------------

TRIGGER_UTTERANCE = 'Ouvre Wikipedia et cherche « Rome wars », puis ouvre le premier lien'


def test_the_trigger_utterance_yields_three_sub_goals():
    """
    Three, not two. A naive split on `puis|ensuite|then` gives
    ["Ouvre Wikipedia et cherche Rome wars", "ouvre le premier lien"] — the
    `et` before a second action verb is a cut too, and missing it would let the
    navigate and the search collapse back into one step.
    """
    goals = _derive_sub_goals(TRIGGER_UTTERANCE)

    assert [g["action"] for g in goals] == ["navigate", "search", "open_result"]
    assert [g["order"] for g in goals] == [1, 2, 3]
    assert all(g["done"] is False for g in goals)


@pytest.mark.parametrize(
    "text,actions",
    [
        ("ouvre wikipedia puis cherche rome wars", ["navigate", "search"]),
        (
            "va sur boulanger.com et cherche un aspirateur puis trie par prix croissant",
            ["navigate", "search", "sort"],
        ),
        ("ouvre amazon, ensuite cherche un clavier", ["navigate", "search"]),
    ],
)
def test_sequence_markers_split_into_steps(text, actions):
    assert [g["action"] for g in _derive_sub_goals(text)] == actions


@pytest.mark.parametrize(
    "text",
    [
        # Two objects, one act. `et` here joins nouns, not instructions — the
        # false-split this guard exists to prevent.
        "reserve moi un hotel et un vol",
        "cherche un hotel a Tunis",
        "va sur med.tn",
        "bonjour",
        "",
    ],
)
def test_single_step_requests_get_no_sub_goals(text):
    """Empty, not a one-entry list: the field means 'there are several things
    to do', and a lone entry is noise on every ordinary request."""
    assert _derive_sub_goals(text) == []


def test_ensure_goal_fields_records_the_users_own_words():
    result = _ensure_goal_fields({"status": "feasible"}, TRIGGER_UTTERANCE)
    assert result["user_goal"] == TRIGGER_UTTERANCE
    assert len(result["sub_goals"]) == 3


def test_ensure_goal_fields_never_overrides_the_model():
    """A model that named its own steps understands the request better than a
    regex over it does."""
    model_goals = [
        {"order": 1, "action": "navigate", "what": "Wikipedia"},
        {"order": 2, "action": "read", "what": "l'article"},
    ]
    result = _ensure_goal_fields(
        {"status": "feasible", "user_goal": "déjà noté", "sub_goals": model_goals},
        TRIGGER_UTTERANCE,
    )
    assert result["user_goal"] == "déjà noté"
    assert [g["action"] for g in result["sub_goals"]] == ["navigate", "read"]


# --- the schema tolerates whatever a model actually sends -------------------


def test_sub_goals_are_normalised_and_renumbered():
    out = Agent5Output(
        status="feasible",
        intent_type="specific_task",
        confidence=0.9,
        sub_goals=[
            {"order": 2, "action": "SEARCH", "what": "  Rome wars  "},
            {"order": 1, "action": "navigate", "what": "Wikipedia"},
        ],
    )
    # Sorted by the model's stated order, then renumbered from 1 so no two
    # steps can share an identity in the planner's [FAIT] list.
    assert [(g["order"], g["action"], g["what"]) for g in out.sub_goals] == [
        (1, "navigate", "Wikipedia"),
        (2, "search", "Rome wars"),
    ]


def test_malformed_sub_goal_entries_are_dropped_not_fatal():
    """A model that returns three good steps and one broken one should give the
    user three steps, not an error — unlike `status`, this field is an
    enrichment, not the contract."""
    out = Agent5Output(
        status="feasible",
        intent_type="specific_task",
        confidence=0.9,
        sub_goals=[
            {"order": 1, "action": "navigate", "what": "Wikipedia"},
            {"order": 2, "action": "teleport", "what": "nowhere"},  # invented verb
            {"order": 3, "action": "search", "what": ""},           # no content
            "not a dict",
            {"order": 4, "action": "open_result", "what": "premier lien"},
        ],
    )
    assert [g["action"] for g in out.sub_goals] == ["navigate", "open_result"]
    out.validate()


def test_absent_goal_fields_are_none_not_empty_string():
    """'We were not told' must stay distinguishable from 'there is no goal'."""
    out = Agent5Output(status="feasible", intent_type="specific_task", confidence=0.9)
    assert out.user_goal is None
    assert out.success_criteria is None
    assert out.sub_goals == []


def test_goal_fields_survive_a_round_trip():
    """The device reads these off `to_dict`. A field that does not survive here
    never leaves the backend."""
    original = Agent5Output(
        status="feasible",
        intent_type="specific_task",
        confidence=0.9,
        user_goal=TRIGGER_UTTERANCE,
        success_criteria="un article Wikipédia est ouvert",
        sub_goals=[{"order": 1, "action": "search", "what": "Rome wars"}],
    )
    restored = Agent5Output.from_dict(original.to_dict())
    assert restored.user_goal == TRIGGER_UTTERANCE
    assert restored.success_criteria == "un article Wikipédia est ouvert"
    assert restored.sub_goals == original.sub_goals


def test_the_request_survives_a_yes_no_confirmation():
    """
    THE CONFIRMATION TRAP, from the boulanger log:

        agent5 {"status":"feasible", ..., "sub_goals": 0, "has_user_goal": true}

    Agent 5 proposes a site, the user says « oui », and `handle` is called with
    "oui" — not with the request. `_ensure_goal_fields` therefore derived the
    steps of the word "oui", which is none, and the planner received a confirmed
    multi-step task with no steps on it.
    """
    from agent5 import _remember_user_text

    agent = Agent5(use_llm=False)
    request = "ouvre boulanger.com et cherche un aspirateur balai"

    # A candidate parked for confirmation, as `_ensure_site_and_confirmation`
    # leaves it — and with no goal fields, as a model that named none would.
    candidate = dict(agent.handle(request))
    candidate["status"] = "feasible"
    candidate.pop("user_goal", None)
    candidate.pop("sub_goals", None)
    _remember_user_text(candidate, request)
    agent.pending_confirmation = candidate

    confirmed = agent.handle("oui")

    assert confirmed["status"] == "feasible"
    assert confirmed["user_goal"] == request, "the answer 'oui' is not the goal"
    assert [g["action"] for g in confirmed["sub_goals"]] == ["navigate", "search"]
    # The private carrier must never reach the schema.
    assert "_user_text" not in confirmed
