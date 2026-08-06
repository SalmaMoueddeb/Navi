"""
Agent 4 and the rule-based path must agree.

WHY THIS IS THE MOST IMPORTANT TEST IN THE BACKEND. The mini-games run before
login. `localAdaptation.js` turns them into an adaptation on the device
immediately, because the screen the user meets next is the auth form and waiting
for a round-trip would leave the one screen that most needs adapting unadapted.
Later, the same measurements sync and Agent 4 merges them server-side.

If the two disagree, the interface changes under the user the first time they sign
in — text reflows, targets resize — for no reason they caused. They did not do
anything. It just moved.

`backends/adaptation.py:derive_adaptation` is the executable mirror of
`localAdaptation.js` (same thresholds, same rungs, asserted by
`localAdaptation.check.js` on the client side). So asserting Agent 4 against it
asserts Agent 4 against the device.
"""

import os
import sys
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import pytest  # noqa: E402

import agent4_runtime  # noqa: E402
from adaptation import (  # noqa: E402
    BASE_TOUCH_TARGET,
    derive_adaptation,
    handoff_to_proposal,
)

agent4 = agent4_runtime.load()
requires_agent4 = pytest.mark.skipif(agent4 is None, reason="Agent 4 could not be loaded")


def rows(**named: float) -> list[dict]:
    return [{"name": name, "value": value, "trend": "stable"} for name, value in named.items()]


def through_agent4(capability_rows: list[dict]):
    """
    Capability rows -> Agent 4's merge -> a proposal.

    Deliberately the real pipeline: the same parser the `/capabilities/sync`
    route uses, the real merge engine, the real handoff builder. A test that
    hand-built a handoff would assert the bridge and miss the parser.
    """
    payload = agent4.schemas.EvidenceSourcesPayload(
        evidence_sources=[{"source": "user_state", "data": {"capabilities": capability_rows}}]
    )
    signals = agent4.normalize.normalize_evidence(payload)
    profile = agent4.models.CurrentProfile(
        user_context=agent4.models.UserContext(
            user_id="parity", device_type="test", os_version="test"
        )
    )
    agent4.engine.merge_signals(profile, signals, agent4.validation.FULL_VALIDATION_SCHEMA)
    return handoff_to_proposal(agent4.output.build_handoff(profile, signals))


# The cases that matter: each threshold, from both sides, plus the compound case.
PARITY_CASES = [
    pytest.param(rows(reading_comfort=0.9), id="comfortable-reader"),
    pytest.param(rows(reading_comfort=0.45), id="reading-just-below-threshold"),
    pytest.param(rows(reading_comfort=0.2), id="reading-very-low"),
    pytest.param(rows(motor_precision=0.9), id="precise-motor"),
    pytest.param(rows(motor_precision=0.55), id="motor-just-below-threshold"),
    pytest.param(rows(motor_precision=0.3), id="motor-very-low"),
    pytest.param(rows(tremor_index=0.1), id="steady-hand"),
    pytest.param(rows(tremor_index=0.45), id="tremor-moderate"),
    pytest.param(rows(tremor_index=0.8), id="tremor-high"),
    pytest.param(rows(mistap_rate=0.7), id="high-mistap"),
    pytest.param(rows(hesitation_rate=0.6), id="high-hesitation"),
    pytest.param(
        rows(reading_comfort=0.2, motor_precision=0.3, tremor_index=0.8,
             mistap_rate=0.7),
        id="everything-at-once",
    ),
    pytest.param(
        rows(reading_comfort=0.45, motor_precision=0.55, tremor_index=0.45),
        id="everything-just-past-threshold",
    ),
]


@requires_agent4
@pytest.mark.parametrize("capability_rows", PARITY_CASES)
def test_agent4_and_rule_based_agree_on_font_and_target(capability_rows):
    """The two numbers the user would actually see move."""
    rule_based = derive_adaptation(capability_rows) or {}
    agent4_based = through_agent4(capability_rows) or {}

    assert agent4_based.get("fontScale") == rule_based.get("fontScale")
    assert agent4_based.get("minTouchTarget") == rule_based.get("minTouchTarget")


@requires_agent4
@pytest.mark.parametrize("capability_rows", PARITY_CASES)
def test_agent4_and_rule_based_agree_on_whether_to_adapt_at_all(capability_rows):
    """
    Agreeing on the values is not enough if one proposes and the other stays
    silent: the user would still see a change appear out of nowhere on sign-in.
    """
    assert bool(through_agent4(capability_rows)) == bool(derive_adaptation(capability_rows))


@requires_agent4
@pytest.mark.parametrize("capability_rows", PARITY_CASES)
def test_agent4_never_proposes_something_less_accessible(capability_rows):
    """
    The invariant that must hold even if every threshold above is wrong.

    Whatever the merge produced, the proposal can only ever enlarge, raise
    contrast, or reduce motion.
    """
    proposal = through_agent4(capability_rows)
    if not proposal:
        return

    if "fontScale" in proposal:
        assert proposal["fontScale"] >= 1.0
    if "minTouchTarget" in proposal:
        assert proposal["minTouchTarget"] >= BASE_TOUCH_TARGET
    if "contrast" in proposal:
        assert proposal["contrast"] == "high", "contrast may only ever be raised"
    if "reduceMotion" in proposal:
        assert proposal["reduceMotion"] is True, "motion may only ever be reduced"


@requires_agent4
def test_a_locked_field_is_never_proposed_over():
    """An explicit choice by the user is not a suggestion to revisit."""
    profile = agent4.models.CurrentProfile(
        user_context=agent4.models.UserContext(
            user_id="locked", device_type="test", os_version="test"
        )
    )
    profile.profile["font_scale"] = agent4.models.ProfileField(
        value=1.45,
        confidence=1.0,
        source=agent4.models.SourceType.EXPLICIT,
        locked=True,
        last_updated_at=datetime.utcnow(),
    )
    proposal = handoff_to_proposal(agent4.output.build_handoff(profile, []))
    assert proposal is None or "fontScale" not in proposal


@requires_agent4
def test_an_empty_profile_proposes_nothing():
    profile = agent4.models.CurrentProfile(
        user_context=agent4.models.UserContext(
            user_id="empty", device_type="test", os_version="test"
        )
    )
    assert handoff_to_proposal(agent4.output.build_handoff(profile, [])) is None


def test_no_handoff_proposes_nothing():
    """Agent 4 unavailable must read as 'no opinion', not as 'no adaptation needed'."""
    assert handoff_to_proposal(None) is None
