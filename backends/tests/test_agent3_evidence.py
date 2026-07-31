"""
The Agent 3 -> Agent 4 bridge.

The reason these are worth asserting: the mapping is not symmetric, and the
asymmetries are all deliberate. Getting one backwards does not crash anything —
it silently makes the interface worse for the user whose analysis triggered it.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest  # noqa: E402

import agent4_runtime  # noqa: E402
from agent3_evidence import agent3_to_evidence  # noqa: E402

# Loaded through the same shim production uses. Importing `parsers.communication`
# directly here would resolve to `backends/parsers/` and fail — which is the whole
# reason `agent4_runtime` exists.
agent4 = agent4_runtime.load()
requires_agent4 = pytest.mark.skipif(agent4 is None, reason="Agent 4 could not be loaded")


def _parse_communication(evidence: dict):
    """Bridge output through Agent 4's real normalization, as the chat route does."""
    payload = agent4.schemas.EvidenceSourcesPayload(
        evidence_sources=[{"source": "communication_agent", "data": evidence}]
    )
    return agent4.normalize.normalize_evidence(payload)


def analysis(clarity="clear", confusion="none", fatigue="none", categories=None):
    """A minimal Agent3Output-shaped dict; only the fields the bridge reads."""
    return {
        "communication_analysis": {"clarity": clarity, "confidence": 0.9},
        "current_state": {
            "confusion": {"level": confusion, "confidence": 0.8},
            "fatigue": {"level": fatigue, "confidence": 0.8},
        },
        "problem_analysis": {
            "problem_detected": bool(categories),
            "problem_categories": categories or [],
            "confidence": 0.7,
        },
    }


def test_clarity_becomes_a_comprehension_score():
    assert agent3_to_evidence(analysis(clarity="clear"))["comprehension_score"] == 1.0
    assert agent3_to_evidence(analysis(clarity="unclear"))["comprehension_score"] == 0.0
    assert agent3_to_evidence(analysis(clarity="ambiguous"))["comprehension_score"] == 0.33


def test_confusion_discounts_clarity_rather_than_replacing_it():
    """Clear prose reporting a comprehension problem is still evidence of one."""
    clear = agent3_to_evidence(analysis(clarity="clear"))["comprehension_score"]
    confused = agent3_to_evidence(analysis(clarity="clear", confusion="high"))
    assert confused["comprehension_score"] < clear
    assert confused["comprehension_score"] == 0.5


@requires_agent4
def test_overload_asks_for_sparser_text_not_denser():
    """
    The invariant that is easy to invert. `parse_communication_output` maps
    response_complexity low -> sparse, so a user who was overwhelmed must report
    LOW capacity. Reporting "high" would hand them more to read.
    """
    evidence = agent3_to_evidence(analysis(categories=["information_overload"]))
    assert evidence["response_complexity"] == "low"

    # And prove it against the real parser, not against our reading of it.
    signals = _parse_communication(evidence)
    density = next(s for s in signals if s.field_name == "text_density_preference")
    assert density.value == "sparse"


def test_no_overload_reports_no_density_preference():
    """Absence of a problem is not evidence of a preference."""
    assert "response_complexity" not in agent3_to_evidence(analysis())


def test_pace_from_response_time():
    assert agent3_to_evidence(analysis(), response_time_seconds=90)["interaction_pace"] == "slow"
    assert agent3_to_evidence(analysis(), response_time_seconds=3)["interaction_pace"] == "fast"
    assert agent3_to_evidence(analysis(), response_time_seconds=20)["interaction_pace"] == "normal"


def test_fatigue_outranks_a_fast_reply():
    evidence = agent3_to_evidence(analysis(fatigue="high"), response_time_seconds=2)
    assert evidence["interaction_pace"] == "slow"


def test_voice_is_reported_but_never_denied():
    """
    The accessibility asymmetry. Speaking is evidence of needing voice support;
    typing is not evidence of not needing it, and a profile must not be able to
    lose a capability the user never asked to give up.
    """
    spoken = agent3_to_evidence(analysis(), interaction_mode="voice")
    assert spoken["preferred_modality"] == "voice"
    assert spoken["voice_preference"] is True

    typed = agent3_to_evidence(analysis(), interaction_mode="text")
    assert "voice_preference" not in typed
    assert "preferred_modality" not in typed


def test_junk_in_gives_empty_out():
    """Callers treat {} as 'no evidence this turn', so it must never raise."""
    assert agent3_to_evidence(None) == {}
    assert agent3_to_evidence("not a dict") == {}
    assert agent3_to_evidence({}) == {}
    assert agent3_to_evidence({"communication_analysis": "wrong type"}) == {}


@requires_agent4
def test_bridge_output_is_accepted_by_agent4s_parser():
    """
    End to end over the real parser: whatever this bridge emits must survive
    `parse_communication_output` and land inside the source weight cap.
    """
    SOURCE_WEIGHT_CAPS = agent4.models.SOURCE_WEIGHT_CAPS
    SourceType = agent4.models.SourceType

    evidence = agent3_to_evidence(
        analysis(clarity="ambiguous", confusion="medium", categories=["information_overload"]),
        interaction_mode="voice",
        response_time_seconds=120,
    )
    signals = _parse_communication(evidence)

    assert signals, "the bridge produced evidence the parser ignored entirely"
    cap = SOURCE_WEIGHT_CAPS[SourceType.COMMUNICATION_AGENT]
    for signal in signals:
        assert signal.confidence <= cap
        assert signal.field_name
