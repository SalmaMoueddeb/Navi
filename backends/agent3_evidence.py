"""
Agent 3's analysis, translated into evidence Agent 4 can merge.

Agent 3 emits a rich nested analysis (`Agent3Output`) whose last field is
literally named `summary_for_agent_4` — the two agents were designed to be
connected. But `Agent4/parsers/communication.py` expects a flat dict of five
optional keys, so something has to bridge the shapes. This is that bridge, and
it is deliberately a pure function: no LLM, no I/O, no Agent 3 import, so it
can be tested against a recorded analysis.

WHAT IS NOT HERE. Agent 3 reports obstacles, causes and uncertainties. None of
that becomes profile evidence: a user who was blocked once by a confusing page
has not thereby acquired a permanent trait. Only the five signals below survive,
each capped at 0.05 by `SOURCE_WEIGHT_CAPS`, so a single conversation nudges the
profile rather than rewriting it.

THE ASYMMETRY THAT MATTERS. Signals are only emitted when they would ADD
support: `voice_preference` is reported when the user speaks, never denied when
they type. Inferring "does not need voice" from silence would let a profile
lose accessibility support the user never asked to lose — and unlike a font
scale, nobody notices a capability quietly going away until they need it.
"""

from typing import Any, Optional

# Clarity is Agent 3's judgement of how well the user managed to express
# themselves. It is the closest thing in the analysis to a comprehension
# measure, so it seeds `reading_effort` via its inverse.
_CLARITY_SCORES = {
    "clear": 1.0,
    "partially_clear": 0.66,
    "ambiguous": 0.33,
    "unclear": 0.0,
}

# Confusion is about the interaction, not the sentence, so it discounts the
# clarity reading rather than replacing it. A perfectly phrased "je ne comprends
# plus rien" is clear prose reporting a comprehension problem.
_CONFUSION_DISCOUNTS = {"high": 0.5, "medium": 0.75}

# Seconds the user took to reply. Generous on both ends: this is one sample of
# one message, and the cost of being wrong is a pacing preference that makes the
# app wait longer than it needed to.
PACE_SLOW_SECONDS = 45.0
PACE_FAST_SECONDS = 8.0

# Categories that mean "there was too much on screen". `parse_communication_output`
# maps response_complexity low -> sparse, so overload must report LOW capacity to
# earn sparser text. Reporting "high" would read as "this user handles dense
# content well" and give someone who just told us they were overwhelmed more to
# read.
_OVERLOAD_CATEGORIES = {
    "information_overload",
    "ambiguous_information",
    "contradictory_information",
    "disorganized_information",
}


def _level(state: dict[str, Any], axis: str) -> Optional[str]:
    entry = state.get(axis)
    if not isinstance(entry, dict):
        return None
    level = entry.get("level")
    return str(level).lower() if level else None


def agent3_to_evidence(
    analysis: Optional[dict[str, Any]],
    *,
    interaction_mode: str = "text",
    response_time_seconds: Optional[float] = None,
) -> dict[str, Any]:
    """
    `Agent3Output.model_dump()` -> the flat dict `parse_communication_output` reads.

    Returns `{}` when nothing could be derived, which callers treat as "no
    evidence this turn" rather than as an error. Takes scalars rather than the
    `ChatTurn` model so this module stays importable from anywhere, including a
    test that has no FastAPI app.
    """
    if not isinstance(analysis, dict):
        return {}

    evidence: dict[str, Any] = {}

    communication = analysis.get("communication_analysis")
    if isinstance(communication, dict):
        clarity = str(communication.get("clarity", "")).lower()
        if clarity in _CLARITY_SCORES:
            score = _CLARITY_SCORES[clarity]
            state = analysis.get("current_state")
            if isinstance(state, dict):
                confusion = _level(state, "confusion")
                score *= _CONFUSION_DISCOUNTS.get(confusion, 1.0)
            evidence["comprehension_score"] = round(score, 4)

    problem = analysis.get("problem_analysis")
    if isinstance(problem, dict):
        categories = problem.get("problem_categories") or []
        if any(str(c).lower() in _OVERLOAD_CATEGORIES for c in categories):
            evidence["response_complexity"] = "low"

    if isinstance(response_time_seconds, (int, float)) and response_time_seconds > 0:
        if response_time_seconds >= PACE_SLOW_SECONDS:
            evidence["interaction_pace"] = "slow"
        elif response_time_seconds <= PACE_FAST_SECONDS:
            evidence["interaction_pace"] = "fast"
        else:
            evidence["interaction_pace"] = "normal"

    # Fatigue reported by Agent 3 outranks a fast typist: someone tired who
    # replied quickly still benefits from the app slowing down.
    state = analysis.get("current_state")
    if isinstance(state, dict) and _level(state, "fatigue") in ("medium", "high"):
        evidence["interaction_pace"] = "slow"

    if str(interaction_mode).lower() == "voice":
        evidence["preferred_modality"] = "voice"
        evidence["voice_preference"] = True

    return evidence
