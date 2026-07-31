"""
Deciding whether to ASK the user to change the interface.

The rule this module exists to enforce: profiling proposes, the user disposes.
Nothing here writes `user_profiles.adaptation`. It writes a proposal, and the
proposal changes nothing until it is answered — unless the user has explicitly
chosen `adaptationMode: "auto"`, which is them answering in advance.

Mirrors `apps/mobile/services/calculations/localAdaptation.js`. The client
derives the same adaptation on-device from the mini-games so it can adapt
before it has an account; this is the same logic over the fuller evidence the
server can see. They must agree, or the interface changes for no reason the
user caused the moment the first sync lands.
"""

from datetime import datetime, timezone
from typing import Any, Optional

import config
import database
import profiling

READING_COMFORT_LOW = 0.5
READING_COMFORT_VERY_LOW = 0.3
MOTOR_PRECISION_LOW = 0.6
MOTOR_PRECISION_VERY_LOW = 0.4
TREMOR_HIGH = 0.35
TREMOR_VERY_HIGH = 0.6
DETAIL_AFFINITY_LOW = 0.4

BASE_TOUCH_TARGET = 44


def _value(capabilities: list[dict], name: str) -> Optional[float]:
    for row in capabilities:
        if row.get("name") == name and isinstance(row.get("value"), (int, float)):
            return float(row["value"])
    return None


def derive_adaptation(capabilities: list[dict]) -> Optional[dict]:
    """
    Capability rows -> an adaptation, or None.

    Only ever makes things easier to operate: bigger targets, bigger text, more
    contrast, less motion. Nothing here can shrink anything, so a misread of the
    evidence can never leave the app harder to use than the accessible default.
    """
    changes: dict = {}
    reasons: list[str] = []

    reading_comfort = _value(capabilities, "reading_comfort")
    motor_precision = _value(capabilities, "motor_precision")
    tremor_index = _value(capabilities, "tremor_index")
    detail_affinity = _value(capabilities, "detail_processing_affinity")

    if reading_comfort is not None and reading_comfort < READING_COMFORT_LOW:
        changes["fontScale"] = 1.45 if reading_comfort < READING_COMFORT_VERY_LOW else 1.25
        reasons.append("lecture plus confortable en plus grand")

    touch_target = BASE_TOUCH_TARGET
    if motor_precision is not None and motor_precision < MOTOR_PRECISION_LOW:
        touch_target = max(touch_target, 60 if motor_precision < MOTOR_PRECISION_VERY_LOW else 52)
        reasons.append("cibles plus grandes")
    if tremor_index is not None and tremor_index > TREMOR_HIGH:
        touch_target = max(touch_target, 60 if tremor_index > TREMOR_VERY_HIGH else 56)
        changes["reduceMotion"] = True
        reasons.append("moins d’animations")
    if touch_target > BASE_TOUCH_TARGET:
        changes["minTouchTarget"] = touch_target

    if detail_affinity is not None and detail_affinity < DETAIL_AFFINITY_LOW:
        changes["contrast"] = "high"
        reasons.append("contraste renforcé")

    if not changes:
        return None

    return {
        **changes,
        "profile_id": _profile_id(changes),
        "reason": ", ".join(reasons),
    }


# --- Agent 4's profile -> the same proposal shape ---------------------------

# The rungs. `derive_adaptation` above, `localAdaptation.js` on the device and
# this bridge all choose from these and nothing else. Agent 4's merge produces
# continuous values; snapping them here is what stops the server proposing 1.31
# when the phone already applied 1.25 and the text visibly reflowing on first
# sync for no reason the user caused.
FONT_SCALE_LADDER = (1.25, 1.45)
READING_EFFORT_HIGH = 1.0 - READING_COMFORT_LOW          # 0.5
READING_EFFORT_VERY_HIGH = 1.0 - READING_COMFORT_VERY_LOW  # 0.7

# Tremor reaches this bridge already bucketed by `Agent4/parsers/user_state.py`,
# so the buckets map back onto the sizes the rule-based path picks for the same
# tremor readings.
TOUCH_TARGET_FOR_BUCKET = {"large": 60, "medium": 56}


def _field(handoff: Any, name: str) -> Optional[Any]:
    """
    One field's value from a ProfileHandoff, if it is safe to act on.

    Locked fields are skipped: a lock means the user chose that value
    explicitly, and proposing a change to it would be asking them to reconsider
    a decision they already made.
    """
    profile = getattr(handoff, "profile", None) or {}
    entry = profile.get(name)
    if entry is None:
        return None
    if (getattr(handoff, "locks", None) or {}).get(name):
        return None
    return getattr(entry, "value", None)


def _snap_font_scale(raw: Any) -> Optional[float]:
    """Continuous font scale -> the nearest rung at or below it, or None."""
    if not isinstance(raw, (int, float)):
        return None
    value = float(raw)
    chosen = None
    for rung in FONT_SCALE_LADDER:
        if value >= rung - 0.05:
            chosen = rung
    return chosen


def handoff_to_proposal(handoff: Any) -> Optional[dict]:
    """
    Agent 4's merged profile -> the proposal shape the mobile app already reads.

    Translates only the fields that map onto an adaptive token, and only ever in
    the direction that makes the interface easier to operate. There is no path
    through this function that can shrink a target, shrink text, lower contrast
    or re-enable motion — a merge that went wrong can leave the interface
    unchanged, never worse than the accessible default.

    Returns None when nothing is worth proposing, matching `derive_adaptation`.
    """
    if handoff is None:
        return None

    changes: dict = {}
    reasons: list[str] = []

    # reading_effort is 1 - reading_comfort by construction in both parsers, so
    # the same measurement lands on the same rung here as in the rule-based path.
    font_scale = _snap_font_scale(_field(handoff, "font_scale"))
    if font_scale is None:
        effort = _field(handoff, "reading_effort")
        if isinstance(effort, (int, float)) and float(effort) > READING_EFFORT_HIGH:
            font_scale = 1.45 if float(effort) > READING_EFFORT_VERY_HIGH else 1.25
    if font_scale:
        changes["fontScale"] = font_scale
        reasons.append("lecture plus confortable en plus grand")

    # Whichever motor signal asks for more wins, exactly as in derive_adaptation:
    # an imprecise drag and an unsteady hand both mean "this target is too small",
    # and taking the max stops one measurement quietly undoing the other.
    touch_target = BASE_TOUCH_TARGET

    precision = _field(handoff, "gesture_precision")
    if isinstance(precision, (int, float)) and float(precision) < MOTOR_PRECISION_LOW:
        touch_target = max(
            touch_target, 60 if float(precision) < MOTOR_PRECISION_VERY_LOW else 52
        )
        reasons.append("cibles plus grandes")

    bucket = _field(handoff, "touch_target")
    if isinstance(bucket, str) and bucket in TOUCH_TARGET_FOR_BUCKET:
        touch_target = max(touch_target, TOUCH_TARGET_FOR_BUCKET[bucket])
        changes["reduceMotion"] = True
        reasons.append("moins d’animations")

    if touch_target > BASE_TOUCH_TARGET:
        changes["minTouchTarget"] = touch_target

    # visual_load is 1 - detail_processing_affinity, again by construction.
    visual_load = _field(handoff, "visual_load")
    if isinstance(visual_load, (int, float)) and float(visual_load) > (1.0 - DETAIL_AFFINITY_LOW):
        changes["contrast"] = "high"
        reasons.append("contraste renforcé")
    elif _field(handoff, "contrast") == "high":
        changes["contrast"] = "high"
        reasons.append("contraste renforcé")

    if _field(handoff, "pacing") == "slow":
        changes["reduceMotion"] = True
        if "moins d’animations" not in reasons:
            reasons.append("moins d’animations")

    if not changes:
        return None

    return {
        **changes,
        "profile_id": _profile_id(changes),
        "reason": ", ".join(reasons),
    }


def _profile_id(changes: dict) -> str:
    """
    Content-derived and stable, so the same evidence always names the same
    profile. The on-device agent scopes its trend comparisons by this id — a
    fresh id each time would shatter one profile's history into fragments too
    short to compute a trend from.
    """
    parts = [f"{key}-{changes[key]}" for key in sorted(changes)]
    return "server:" + "_".join(parts)


def _describe_changes(proposed: dict, active: dict) -> list[dict]:
    """What the prompt shows the user. A change they cannot see is not a change
    they can meaningfully consent to."""
    tokens = ("fontScale", "minTouchTarget", "contrast", "reduceMotion")
    return [
        {"token": token, "from": active.get(token), "to": proposed[token]}
        for token in tokens
        if token in proposed and proposed.get(token) != active.get(token)
    ]


def maybe_propose_adaptation(user_id: str) -> Optional[dict]:
    """
    Called after capabilities change. Returns the proposal it raised, if any.

    Four reasons to stay silent, in order of how much they matter:
      - the user turned adaptation off;
      - the evidence points at the adaptation already in force;
      - they already refused this exact profile;
      - a proposal is already waiting to be answered.
    The last one matters more than it looks: replacing an unanswered proposal
    with a new one means the thing the user was reading about changes while they
    are deciding.
    """
    profile = database.fetch_profile(user_id) or {}
    preferences = profile.get("preferences") or {}
    mode = preferences.get("adaptationMode", "ask")

    if mode == "off":
        return None

    # Agent 4 first, because it has seen every source and knows how confident it
    # is; the rule-based derivation as the fallback, because it is what the
    # device itself runs and it must keep working when Agent 4 cannot load.
    proposed = handoff_to_proposal(profiling.current_handoff(user_id))
    if not proposed:
        capabilities = database.get_capabilities(user_id)
        proposed = derive_adaptation(capabilities)
    if not proposed:
        return None

    active = profile.get("adaptation") or {}
    if active.get("profile_id") == proposed["profile_id"]:
        return None

    metadata = profile.get("metadata") or {}
    if proposed["profile_id"] in (metadata.get("refused_adaptations") or []):
        return None

    pending = metadata.get("proposed_adaptation")
    if pending and pending.get("status") == "pending":
        if pending.get("profile_id") == proposed["profile_id"]:
            return pending
        # A materially different proposal supersedes the old one; a marginal
        # one does not get to interrupt a decision in progress.
        if not _materially_different(pending, proposed):
            return pending

    proposal = {
        **proposed,
        "proposed_at": int(datetime.now(timezone.utc).timestamp() * 1000),
        "changes": _describe_changes(proposed, active),
    }

    # The user asked not to be consulted. That is consent, given in advance.
    if mode == "auto":
        database.save_accepted_adaptation(user_id, proposed)
        return None

    database.propose_adaptation(user_id, proposal)
    return proposal


def _materially_different(pending: dict, proposed: dict) -> bool:
    font_delta = abs((pending.get("fontScale") or 1) - (proposed.get("fontScale") or 1))
    target_delta = abs(
        (pending.get("minTouchTarget") or BASE_TOUCH_TARGET)
        - (proposed.get("minTouchTarget") or BASE_TOUCH_TARGET)
    )
    return font_delta >= config.ADAPTATION_DELTA or target_delta >= 8
