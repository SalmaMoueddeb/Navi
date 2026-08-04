"""
The planner says how sure it is, and the number is always usable.

WHY IT EXISTS. The device multiplies this into an action-quality score that
decides whether to retry, ask for a screenshot, or ask the user. A score is only
worth having if it is always a number in range — a string or a NaN would not
raise, it would silently poison every comparison downstream, and a bad score is
worse than no score because it looks like a measurement.

WHAT IT IS NOT. A permission gate. Low confidence is logged and feeds the quality
score; it does not stop the agent to ask "shall I?", because that would
reintroduce the confirmation turns removed in round 1. See
`services/calculations/actionEvaluation.js` for how it is actually used.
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


@pytest.fixture
def admitted():
    return browser_planner.admit_task(
        {
            "status": "feasible",
            "intent_type": "specific_task",
            "target_site": "mytek.tn",
            "task_description": "search_general",
            "parameters": {"query": "pc gamer"},
            "confidence": 0.9,
        }
    )


ELEMENTS = [{"ref": "7", "tag": "input", "label": "Rechercher"}]


# --- always a usable number ------------------------------------------------


def test_an_explicit_confidence_survives(admitted):
    action = browser_planner._sanitize(
        {"type": "click", "ref": "7", "confidence": 0.95}, admitted, ELEMENTS
    )
    assert action["confidence"] == 0.95


def test_a_missing_confidence_defaults_to_middling(admitted):
    """
    High enough that a model which simply forgot the field is not treated as
    lost; low enough that it never outranks an explicit high score.
    """
    action = browser_planner._sanitize({"type": "click", "ref": "7"}, admitted, ELEMENTS)
    assert action["confidence"] == browser_planner.DEFAULT_CONFIDENCE == 0.7


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("0.85", 0.85),   # a string, which models return often
        (85, 0.85),       # answered on a 0-100 scale
        (100, 1.0),
        (1.5, 1.0),       # above 100 is nonsense; clamp
        (-0.5, 0.0),
        (0, 0.0),
    ],
)
def test_odd_but_meaningful_values_are_normalised(raw, expected):
    assert browser_planner._clamp_confidence(raw) == pytest.approx(expected)


@pytest.mark.parametrize("raw", ["high", "", None, [], {}, float("nan")])
def test_meaningless_values_fall_back_rather_than_poisoning_the_score(raw):
    """
    THE assertion this file exists for. `float("nan")` is the dangerous one: it
    is a number, it passes every type check, and every comparison against it is
    false — so an agent scored with it would take no branch at all.
    """
    assert browser_planner._clamp_confidence(raw) == browser_planner.DEFAULT_CONFIDENCE


# --- every path carries it -------------------------------------------------


@pytest.mark.parametrize(
    "action",
    [
        {"type": "click", "ref": "7"},
        {"type": "type", "ref": "7", "text": "pc gamer"},
        {"type": "openAndPick", "ref": "7", "value": "pc gamer"},
        {"type": "scroll"},
        {"type": "done"},
        {"type": "ask", "question": "?"},
        {"type": "navigate", "url": "https://mytek.tn/x"},
    ],
)
def test_confidence_is_present_on_every_action_shape(admitted, action):
    """
    `_sanitize_shape` has five exits. An action without `confidence` reaches the
    device as `undefined`, which its quality score reads as "no opinion" rather
    than "we forgot" — a silent difference in behaviour.
    """
    result = browser_planner._sanitize({**action, "confidence": 0.8}, admitted, ELEMENTS)
    assert isinstance(result["confidence"], float)
    assert 0.0 <= result["confidence"] <= 1.0


# --- a rejected plan loses its score ---------------------------------------


def test_a_downgraded_action_does_not_keep_the_models_confidence(admitted):
    """
    The model said 0.95 about a click it proposed. We refused the ref and
    substituted a wait. Carrying 0.95 over would tell the device we are
    confident about a step we invented because we could not use theirs.
    """
    result = browser_planner._sanitize(
        {"type": "click", "ref": "999", "confidence": 0.95}, admitted, ELEMENTS
    )
    assert result["type"] == "wait"
    assert result["confidence"] <= 0.3


def test_an_unknown_verb_is_also_downgraded(admitted):
    result = browser_planner._sanitize(
        {"type": "teleport", "ref": "7", "confidence": 1.0}, admitted, ELEMENTS
    )
    assert result["type"] == "ask"
    assert result["confidence"] <= 0.3


def test_an_accepted_action_keeps_its_score(admitted):
    """The other direction: a plan we did use must not be quietly devalued."""
    result = browser_planner._sanitize(
        {"type": "click", "ref": "7", "confidence": 0.95}, admitted, ELEMENTS
    )
    assert result["type"] == "click"
    assert result["confidence"] == 0.95


# --- parsing ---------------------------------------------------------------


def test_parsing_normalises_confidence_before_anything_sees_it():
    parsed = browser_planner._extract_json('{"type":"click","ref":"7","confidence":"0.9"}')
    assert parsed["confidence"] == 0.9

    parsed = browser_planner._extract_json('{"type":"done"}')
    assert parsed["confidence"] == browser_planner.DEFAULT_CONFIDENCE


def test_the_prompt_asks_for_it_and_says_low_is_acceptable():
    """
    A model that reads "low confidence is failure" reports high confidence
    always, and the signal is worth nothing.
    """
    lowered = browser_planner.SYSTEM_PROMPT.lower()
    assert "confidence" in lowered
    assert "honnête" in lowered or "honnete" in lowered
