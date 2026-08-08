"""
Deciding whether to ASK the user to change the interface.

Profiling proposes (layer 1: metadata.proposed_adaptation with suggestions);
the user disposes (layer 2: user_profiles.adaptation) — unless adaptationMode
is "auto".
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
TOUCH_ACCURACY_LOW = 0.6
TOUCH_ACCURACY_VERY_LOW = 0.4
MISTAP_HIGH = 0.45
MISTAP_VERY_HIGH = 0.7
ZOOM_HIGH = 0.4
HESITATION_HIGH = 0.45
REACTION_SLOW_MS = 800
REACTION_VERY_SLOW_MS = 1400

BASE_TOUCH_TARGET = 44


def _value(capabilities: list[dict], name: str) -> Optional[float]:
    for row in capabilities:
        if row.get("name") == name and isinstance(row.get("value"), (int, float)):
            return float(row["value"])
    return None


def _string_value(capabilities: list[dict], name: str) -> Optional[str]:
    for row in capabilities:
        if row.get("name") == name and isinstance(row.get("value"), str):
            return row["value"]
    return None


def derive_adaptation(capabilities: list[dict]) -> Optional[dict]:
    """Capability rows -> an adaptation, or None. Conservative: only easier."""
    changes: dict = {}
    reasons: list[str] = []

    reading_comfort = _value(capabilities, "reading_comfort")
    motor_precision = _value(capabilities, "motor_precision")
    tremor_index = _value(capabilities, "tremor_index")
    touch_accuracy = _value(capabilities, "touch_accuracy")
    reaction_ms = _value(capabilities, "reaction_time_ms")
    mistap_rate = _value(capabilities, "mistap_rate")
    zoom_rate = _value(capabilities, "zoom_rate")
    zoom_reliance = _value(capabilities, "visual_zoom_reliance")
    hesitation_rate = _value(capabilities, "hesitation_rate")

    if reading_comfort is not None and reading_comfort < READING_COMFORT_LOW:
        changes["fontScale"] = (
            1.45 if reading_comfort < READING_COMFORT_VERY_LOW else 1.25
        )
        reasons.append("lecture plus confortable en plus grand")

    zoom_signal = max(zoom_rate or 0.0, zoom_reliance or 0.0)
    if zoom_signal >= ZOOM_HIGH:
        changes["fontScale"] = max(
            changes.get("fontScale") or 1.0, 1.45 if zoom_signal >= 0.7 else 1.25
        )
        if not any("lecture" in r for r in reasons):
            reasons.append("texte plus grand (zoom fréquent)")

    touch_target = BASE_TOUCH_TARGET
    if motor_precision is not None and motor_precision < MOTOR_PRECISION_LOW:
        touch_target = max(
            touch_target, 60 if motor_precision < MOTOR_PRECISION_VERY_LOW else 52
        )
        reasons.append("cibles plus grandes")
    if tremor_index is not None and tremor_index > TREMOR_HIGH:
        touch_target = max(
            touch_target, 60 if tremor_index > TREMOR_VERY_HIGH else 56
        )
        changes["reduceMotion"] = True
        reasons.append("moins d’animations")
    if touch_accuracy is not None and touch_accuracy < TOUCH_ACCURACY_LOW:
        touch_target = max(
            touch_target, 60 if touch_accuracy < TOUCH_ACCURACY_VERY_LOW else 52
        )
        if "cibles plus grandes" not in reasons:
            reasons.append("cibles plus grandes")
    if mistap_rate is not None and mistap_rate >= MISTAP_HIGH:
        touch_target = max(
            touch_target, 60 if mistap_rate >= MISTAP_VERY_HIGH else 56
        )
        if "cibles plus grandes" not in reasons:
            reasons.append("cibles plus grandes")
    if touch_target > BASE_TOUCH_TARGET:
        changes["minTouchTarget"] = touch_target

    if (hesitation_rate is not None and hesitation_rate >= HESITATION_HIGH) or (
        reaction_ms is not None and reaction_ms >= REACTION_SLOW_MS
    ):
        changes["pacing"] = "slow"
        changes["reduceMotion"] = True
        reasons.append("rythme plus lent")
    if reaction_ms is not None and reaction_ms >= REACTION_VERY_SLOW_MS:
        changes["fontScale"] = max(changes.get("fontScale") or 1.0, 1.25)

    font_family = _string_value(capabilities, "font_family")
    if font_family and font_family != "system":
        changes["fontFamily"] = font_family
        if not any("lecture" in r for r in reasons):
            reasons.append("police de lecture")

    if not changes:
        return None

    return {
        **changes,
        "profile_id": _profile_id(changes),
        "reason": ", ".join(reasons),
    }


FONT_SCALE_LADDER = (1.25, 1.45)
READING_EFFORT_HIGH = 1.0 - READING_COMFORT_LOW
READING_EFFORT_VERY_HIGH = 1.0 - READING_COMFORT_VERY_LOW
TOUCH_TARGET_FOR_BUCKET = {"large": 60, "medium": 56}
GESTURE_PRECISION_LOW = MOTOR_PRECISION_LOW
GESTURE_PRECISION_VERY_LOW = MOTOR_PRECISION_VERY_LOW


def _field_value(handoff: Any, name: str):
    """Read an unlocked ProfileField value from a ProfileHandoff."""
    if handoff is None:
        return None
    locks = getattr(handoff, "locks", None) or {}
    if locks.get(name):
        return None
    profile = getattr(handoff, "profile", None) or {}
    field = profile.get(name)
    if field is None:
        return None
    return getattr(field, "value", field if not hasattr(field, "value") else field.value)


def handoff_to_proposal(handoff: Any) -> Optional[dict]:
    """Agent 4's merged profile -> the proposal shape the mobile app already reads."""
    if handoff is None:
        return None

    changes: dict = {}
    reasons: list[str] = []

    reading_effort = _field_value(handoff, "reading_effort")
    if isinstance(reading_effort, (int, float)):
        if reading_effort >= READING_EFFORT_VERY_HIGH:
            changes["fontScale"] = FONT_SCALE_LADDER[1]
            reasons.append("lecture plus confortable en plus grand")
        elif reading_effort >= READING_EFFORT_HIGH:
            changes["fontScale"] = FONT_SCALE_LADDER[0]
            reasons.append("lecture plus confortable en plus grand")

    gesture = _field_value(handoff, "gesture_precision")
    touch_target = BASE_TOUCH_TARGET
    if isinstance(gesture, (int, float)) and gesture < GESTURE_PRECISION_LOW:
        touch_target = max(
            touch_target, 60 if gesture < GESTURE_PRECISION_VERY_LOW else 52
        )
        reasons.append("cibles plus grandes")

    touch_bucket = _field_value(handoff, "touch_target")
    if touch_bucket in TOUCH_TARGET_FOR_BUCKET:
        touch_target = max(touch_target, TOUCH_TARGET_FOR_BUCKET[touch_bucket])
        if "cibles plus grandes" not in reasons:
            reasons.append("cibles plus grandes")
    if touch_target > BASE_TOUCH_TARGET:
        changes["minTouchTarget"] = touch_target

    font = _field_value(handoff, "font_scale")
    if isinstance(font, (int, float)) and font > 1.05:
        snapped = FONT_SCALE_LADDER[1] if font >= 1.35 else FONT_SCALE_LADDER[0]
        changes["fontScale"] = max(changes.get("fontScale") or 1.0, snapped)
        if not any("lecture" in r or "texte" in r for r in reasons):
            reasons.append("texte plus grand")

    visual_load = _field_value(handoff, "visual_load")
    if isinstance(visual_load, (int, float)) and visual_load >= 0.6:
        changes["contrast"] = "high"
        reasons.append("contraste renforcé")

    pacing = _field_value(handoff, "pacing")
    if pacing == "slow":
        changes["pacing"] = "slow"
        changes["reduceMotion"] = True
        reasons.append("rythme plus lent")

    font_family = _field_value(handoff, "font_family")
    if isinstance(font_family, str) and font_family != "system":
        changes["fontFamily"] = font_family
        if not any("lecture" in r for r in reasons):
            reasons.append("police de lecture")

    if not changes:
        return None

    return {
        **changes,
        "profile_id": _profile_id(changes),
        "reason": ", ".join(reasons) or "adaptation proposée",
    }


def _profile_id(changes: dict) -> str:
    parts = [f"{key}-{changes[key]}" for key in sorted(changes)]
    return "server:" + "_".join(parts)


def _describe_changes(proposed: dict, active: dict) -> list[dict]:
    tokens = ("fontScale", "minTouchTarget", "contrast", "reduceMotion", "pacing", "fontFamily")
    return [
        {"token": token, "from": active.get(token), "to": proposed[token]}
        for token in tokens
        if token in proposed and proposed.get(token) != active.get(token)
    ]


def build_suggestions(proposed: dict, active: Optional[dict] = None) -> list[dict]:
    """French human-readable layer-1 suggestion rows."""
    active = active or {}
    suggestions: list[dict] = []
    font = proposed.get("fontScale")
    if font is not None and font != active.get("fontScale"):
        approx_px = int(round(16 * float(font)))
        suggestions.append(
            {
                "id": "fontScale",
                "label": f"Texte plus grand (~{approx_px}px)",
                "token": "fontScale",
                "from": active.get("fontScale", 1),
                "to": font,
            }
        )
    touch = proposed.get("minTouchTarget")
    if touch is not None and touch != active.get("minTouchTarget"):
        suggestions.append(
            {
                "id": "minTouchTarget",
                "label": f"Boutons plus larges ({int(touch)}px)",
                "token": "minTouchTarget",
                "from": active.get("minTouchTarget", BASE_TOUCH_TARGET),
                "to": touch,
            }
        )
    if proposed.get("contrast") == "high" and active.get("contrast") != "high":
        suggestions.append(
            {
                "id": "contrast",
                "label": "Contraste renforcé",
                "token": "contrast",
                "from": active.get("contrast") or "normal",
                "to": "high",
            }
        )
    font_fam = proposed.get("fontFamily")
    if font_fam and font_fam != active.get("fontFamily"):
        font_names = {"atkinson": "Atkinson Hyperlegible", "dyslexia": "Dyslexia", "opendyslexic": "OpenDyslexic"}
        display_name = font_names.get(font_fam, font_fam.capitalize())
        suggestions.append(
            {
                "id": "fontFamily",
                "label": f"Police {display_name}",
                "token": "fontFamily",
                "from": active.get("fontFamily", "system"),
                "to": font_fam,
            }
        )
    if proposed.get("reduceMotion") and not active.get("reduceMotion"):
        suggestions.append(
            {
                "id": "reduceMotion",
                "label": "Moins d’animations",
                "token": "reduceMotion",
                "from": bool(active.get("reduceMotion")),
                "to": True,
            }
        )
    if proposed.get("pacing") == "slow" and active.get("pacing") != "slow":
        suggestions.append(
            {
                "id": "pacing",
                "label": "Rythme plus lent",
                "token": "pacing",
                "from": active.get("pacing") or "normal",
                "to": "slow",
            }
        )
    return suggestions


def maybe_propose_adaptation(user_id: str) -> Optional[dict]:
    """
    Called after capabilities change. Returns the proposal raised, if any.

    CHROME ONLY — font scale, touch targets, contrast, motion. Rewriting the
    PAGE is `page_adapter.adapt_page()`, reached explicitly through
    `POST /web/adapt` when the user presses Adapter. This function used to do
    both, and the page half had weaker guards than the endpoint; see the note
    where it was removed below.
    """
    profile = database.fetch_profile(user_id) or {}
    preferences = profile.get("preferences") or {}
    mode = preferences.get("adaptationMode", "ask")

    if mode == "off":
        return None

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
        if not _materially_different(pending, proposed):
            return pending

    # THE SECOND ADAPTATION PIPELINE USED TO LIVE HERE, and it was the weaker of
    # the two. `adaptation_agent.enrich_page_adaptation` had no clutter map, so
    # nothing checked that a hide selector corresponded to anything on the page;
    # its forbidden list held 11 tags against `page_adapter`'s 36 (no `div`,
    # `span`, `section`, `img`, `table`, `*`, `:root`); and its CSS filter caught
    # `expression(` but neither `@import` nor `javascript:`.
    #
    # It was only ever reachable from the Chrome extension — `page_extract` is
    # sent by `apps/extension/contents/auto-detect.ts` and by nothing in
    # `apps/mobile`, so on mobile the function returned `{}` on its first line.
    # Two pipelines with two different safety guarantees, one of them unused by
    # the product this repo is now about.
    #
    # `POST /web/adapt` → `page_adapter.adapt_page()` is the single path.

    proposal = {
        **proposed,
        "proposed_at": int(datetime.now(timezone.utc).timestamp() * 1000),
        "changes": _describe_changes(proposed, active),
        "suggestions": build_suggestions(proposed, active),
        "status": "pending",
    }

    if mode == "auto":
        executed = {k: v for k, v in proposed.items()}
        database.save_accepted_adaptation(user_id, executed)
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
